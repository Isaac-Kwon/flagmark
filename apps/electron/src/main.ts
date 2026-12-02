// Flagmark desktop shell, main process (spec §12.4, stages E1-E2).
//
// - Windows load the web layer from the permanent origin app://pdf-reviewer/ (protocol.ts).
// - Security: contextIsolation + sandbox, no Node in renderers, a narrow preload API (preload.ts), the web CSP
//   as a response header, external URLs (and links inside PDFs) open in the default browser, same-origin
//   window.open (detached panes ?pane=…, the full-view window ?view=full…, new-PDF windows ?open=…) creates app windows with the same preload.
// - Web layer selection / fallback (webStore.ts), web layer update (webUpdater.ts), shell update (shellUpdater.ts).
import { BrowserWindow, app, dialog, ipcMain, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents, type WebPreferences } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { APP_HOST, APP_SCHEME, APP_URL, BASE_PATH, SHELL_API, USER_DATA_DIR, bootTimeoutMs, devMode, embeddedWebDir, webSigningKeys, webUpdateUrl } from "./config";
import { abortAllFor, abortRequest, keyedProviders, removeProvider, request as aiRequest, saveProvider } from "./aiBridge";
import { LatexMemory, detectMain, loadProject, readCommentsFile, writeCommentsFile, writeEdits, type LoadedProject, type MainCandidate } from "./latexProject";
import { installShellLogCapture, setShellLogConfig, shellLogEntries, type ShellLogConfig } from "./debugLog";
import { installProtocolHandler, registerAppScheme } from "./protocol";
import { IPC, type BootReply, type LatexFindResult, type LatexWriteEdit, type LaunchFile, type ShellEvent } from "./shellApi";
import { ShellUpdater } from "./shellUpdater";
import { WebStore } from "./webStore";
import { WebUpdater } from "./webUpdater";

const APP_ID = "dev.isaack.pdfreviewer";
const MAX_LAUNCH_FILE = 1024 * 1024 * 1024; // 1 GiB

// ---------------------------------------------------------------------------------------------------------
// Before ready

// The profile folder (IndexedDB / localStorage with the user's notes) keeps its pre-rename name: Electron would
// otherwise derive it from productName. Tests and local runs may isolate their profile (never in a packaged app).
if (devMode() && process.env.PDF_REVIEWER_USER_DATA) app.setPath("userData", resolve(process.env.PDF_REVIEWER_USER_DATA));
else app.setPath("userData", join(app.getPath("appData"), USER_DATA_DIR));

// Debug log (console mirror + <userData>/logs/shell.log); installed after userData is final.
void installShellLogCapture(join(app.getPath("userData"), "logs")).then(() =>
  console.info(`pdf-reviewer shell ${app.getVersion()} (api ${SHELL_API}) start: electron ${process.versions.electron}, chrome ${process.versions.chrome}, node ${process.versions.node}, ${process.platform}/${process.arch}${app.isPackaged ? "" : ", unpackaged"}`),
);

registerAppScheme();
app.enableSandbox();
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// ---------------------------------------------------------------------------------------------------------
// URL policy

export function isAppUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST && u.pathname.startsWith(BASE_PATH);
  } catch {
    return false;
  }
}

/** Only web and mail links leave the app; anything else (file:, javascript:, custom schemes) is dropped. */
function openExternalSafe(raw: string): void {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }
  if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:") void shell.openExternal(u.href).catch(() => {});
}

function webPreferences(): WebPreferences {
  return {
    preload: join(__dirname, "preload.js"),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    safeDialogs: true,
    spellcheck: true,
  };
}

// ---------------------------------------------------------------------------------------------------------
// State

let store: WebStore;
let webUpdater: WebUpdater;
let shellUpdater: ShellUpdater;

/** PDFs waiting to be picked up by a window (webContents id -> file paths). */
const launchFiles = new Map<number, string[]>();
/** Paths received before the app was ready (macOS open-file, first-instance argv). */
const pendingPaths: string[] = [];

/** Per window: the web layer it loaded, whether it booted, the fallback timer. */
interface WindowBoot {
  layerId: string | null;
  booted: boolean;
  timer: NodeJS.Timeout | null;
}
const boots = new Map<number, WindowBoot>();
/** Windows reloaded by a fallback, told about it once they boot (webContents id -> notice). */
const rollbackNotices = new Map<number, { from: string; to: string }>();

function broadcast(e: ShellEvent): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.event, e);
}

// ---------------------------------------------------------------------------------------------------------
// Launch files (file association, second instance, macOS open-file)

function pdfPathsFromArgv(argv: string[], cwd: string): string[] {
  const out: string[] = [];
  // argv[0] is the executable; unpackaged runs also pass the app directory.
  for (const a of argv.slice(app.isPackaged ? 1 : 2)) {
    if (!a || a.startsWith("-")) continue;
    const p = isAbsolute(a) ? a : resolve(cwd, a);
    try {
      if (/\.pdf$/i.test(p) && existsSync(p) && statSync(p).isFile()) out.push(p);
    } catch {
      /* not a file */
    }
  }
  return out;
}

async function readLaunchFiles(paths: string[]): Promise<LaunchFile[]> {
  const out: LaunchFile[] = [];
  for (const p of paths) {
    try {
      if (statSync(p).size > MAX_LAUNCH_FILE) continue;
      const data = new Uint8Array(await readFile(p));
      pdfPaths.set(createHash("sha256").update(data).digest("hex"), p);
      out.push({ name: basename(p), data });
    } catch {
      /* vanished or unreadable */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// LaTeX sources of opened PDFs (§10.8). PDFs are named by sha256; paths stay in this process.

/** sha256 -> disk path of PDFs opened in any window (launch files, or noted by the preload). */
const pdfPaths = new Map<string, string>();
/** Hashing in progress for noted paths (find() waits for them). */
const pendingNotes = new Set<Promise<void>>();
/** sha256 -> the main file found or chosen for that PDF. */
const latexSelected = new Map<string, MainCandidate>();
/** token -> loaded project (and the window that loaded it). */
const latexProjects = new Map<string, { wc: number; project: LoadedProject }>();
let latexMemory: LatexMemory | null = null;
const memory = () => (latexMemory ??= new LatexMemory(join(app.getPath("userData"), "latex-projects.json")));

function hashFile(p: string): Promise<string | null> {
  return new Promise((res) => {
    const h = createHash("sha256");
    const s = createReadStream(p);
    s.on("data", (d) => h.update(d));
    s.on("end", () => res(h.digest("hex")));
    s.on("error", () => res(null));
  });
}

function notePdfPath(raw: unknown): void {
  if (typeof raw !== "string" || !isAbsolute(raw) || !/\.pdf$/i.test(raw)) return;
  try {
    if (!statSync(raw).isFile()) return;
  } catch {
    return;
  }
  const job = hashFile(raw).then((sha) => {
    if (sha) pdfPaths.set(sha, raw);
  });
  pendingNotes.add(job);
  void job.finally(() => pendingNotes.delete(job));
}

const isFileSync = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

async function latexFind(sha: string): Promise<LatexFindResult> {
  await Promise.all([...pendingNotes]);
  const pdf = pdfPaths.get(sha) ?? null;
  let sel = latexSelected.get(sha);
  if (!sel || !isFileSync(sel.main)) {
    const remembered = (pdf && memory().get(pdf)) || memory().get(`sha256:${sha}`);
    sel = (pdf ? detectMain(pdf, { remembered }) : remembered && isFileSync(remembered) ? { main: remembered, how: "remembered" as const } : null) ?? undefined;
    if (sel) latexSelected.set(sha, sel);
    else latexSelected.delete(sha);
  }
  return { pdfKnown: !!pdf, main: sel ? { path: sel.main, how: sel.how } : null };
}

async function latexChoose(e: IpcMainInvokeEvent, sha: string): Promise<LatexFindResult> {
  await Promise.all([...pendingNotes]);
  const pdf = pdfPaths.get(sha) ?? null;
  const current = latexSelected.get(sha)?.main;
  const win = BrowserWindow.fromWebContents(e.sender);
  const opts = {
    title: "Main .tex file",
    defaultPath: current ?? (pdf ? dirname(pdf) : undefined),
    properties: ["openFile" as const],
    filters: [
      { name: "LaTeX", extensions: ["tex", "ltx", "latex"] },
      { name: "*", extensions: ["*"] },
    ],
  };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  const chosen = r.canceled ? null : r.filePaths[0];
  if (chosen && isFileSync(chosen)) {
    latexSelected.set(sha, { main: chosen, how: "chosen" });
    memory().set(pdf ?? `sha256:${sha}`, chosen);
  }
  const sel = latexSelected.get(sha);
  return { pdfKnown: !!pdf, main: sel ? { path: sel.main, how: sel.how } : null };
}

function latexProjectFor(e: IpcMainInvokeEvent, token: unknown): LoadedProject | null {
  const p = typeof token === "string" ? latexProjects.get(token) : undefined;
  return p && p.wc === e.sender.id ? p.project : null;
}

// ---------------------------------------------------------------------------------------------------------
// Windows

function createWindow(files: string[] = []): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 480,
    minHeight: 360,
    title: "Flagmark",
    backgroundColor: "#ffffff",
    autoHideMenuBar: true,
    webPreferences: webPreferences(),
  });
  if (files.length) launchFiles.set(win.webContents.id, files);
  void win.loadURL(APP_URL);
  return win;
}

/** One window per PDF: every PDF opened from the OS gets its own window and session (§5, §12.1 navigate-new). */
function openPaths(paths: string[]): void {
  if (!app.isReady()) {
    pendingPaths.push(...paths);
    return;
  }
  if (paths.length === 0) {
    createWindow();
    return;
  }
  for (const p of paths) createWindow([p]);
}

function armBootWatchdog(wc: WebContents, layerId: string): void {
  const b = boots.get(wc.id) ?? { layerId: null, booted: false, timer: null };
  if (b.timer) clearTimeout(b.timer);
  b.layerId = layerId;
  b.booted = false;
  b.timer = null;
  boots.set(wc.id, b);
  const layer = store.current;
  if (layer.embedded || layer.id !== layerId) return;
  b.timer = setTimeout(() => void fallBack(layerId, "no booted signal"), bootTimeoutMs());
}

/** The downloaded layer `layerId` is broken: mark it bad, serve the embedded layer, reload windows that did not boot. */
async function fallBack(layerId: string, reason: string): Promise<void> {
  if (store.current.id !== layerId || store.current.embedded) return;
  console.error(`pdf-reviewer: web layer ${layerId} failed (${reason}); falling back to the embedded layer`);
  await store.markFailed(layerId);
  broadcast({ kind: "web-rolled-back", from: layerId, to: store.current.id });
  for (const w of BrowserWindow.getAllWindows()) {
    const b = boots.get(w.webContents.id);
    if (!b || !b.booted || b.layerId === layerId) {
      if (b?.timer) clearTimeout(b.timer);
      if (b) b.timer = null;
      rollbackNotices.set(w.webContents.id, { from: layerId, to: store.current.id });
      w.webContents.reloadIgnoringCache();
    }
  }
}

function wireWebContents(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      // Same-origin app URL (?pane=…, ?view=full…, ?open=…): a real app window with the same preload and session; window.open
      // keeps its opener so the detach / new-window handshakes (§5) work unchanged.
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: webPreferences() } };
    }
    openExternalSafe(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    openExternalSafe(url);
  });
  wc.on("will-redirect", (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
  wc.on("did-start-navigation", (d) => {
    if (d.isMainFrame && !d.isSameDocument && isAppUrl(d.url)) armBootWatchdog(wc, store.current.id);
  });
  wc.on("render-process-gone", (_e, d) => console.error(`pdf-reviewer: render process gone (wc ${wc.id}): ${d.reason}, exit code ${d.exitCode}`));
  wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (code !== -3) console.error(`pdf-reviewer: load failed (wc ${wc.id}${isMainFrame ? ", main frame" : ""}): ${desc} (${code}) ${url.split("?")[0]}`); // -3: aborted by a newer navigation
  });
  wc.on("preload-error", (_e, path, err) => console.error(`pdf-reviewer: preload error in ${path}: ${err?.message ?? err}`));
  wc.on("destroyed", () => {
    const b = boots.get(wc.id);
    if (b?.timer) clearTimeout(b.timer);
    boots.delete(wc.id);
    launchFiles.delete(wc.id);
    rollbackNotices.delete(wc.id);
    for (const [k, v] of latexProjects) if (v.wc === wc.id) latexProjects.delete(k);
    abortAllFor(wc.id);
  });
}

// ---------------------------------------------------------------------------------------------------------
// IPC (every handler checks that the sender is an app page)

function fromApp(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const url = e.senderFrame?.url ?? "";
  return isAppUrl(url);
}

function handle<T>(channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T): void {
  ipcMain.handle(channel, (e, ...args) => {
    if (!fromApp(e)) throw new Error("forbidden");
    return fn(e, ...args);
  });
}

function installIpc(): void {
  ipcMain.on(IPC.info, (e) => {
    e.returnValue = fromApp(e) ? { shellVersion: app.getVersion(), shellApi: SHELL_API, os: process.platform } : null;
  });
  handle(IPC.booted, async (e, id): Promise<BootReply> => {
    const releaseId = String(id);
    const b = boots.get(e.sender.id) ?? { layerId: releaseId, booted: false, timer: null };
    if (b.timer) clearTimeout(b.timer);
    b.timer = null;
    b.booted = true;
    b.layerId = releaseId;
    boots.set(e.sender.id, b);
    if (await store.markBooted(releaseId).catch(() => false)) {
      // A newly applied release booted: drop releases nobody needs any more (keeps the previous one).
      const inUse = [...boots.values()].map((x) => x.layerId).filter((x): x is string => !!x);
      void store.collectGarbage(inUse).catch(() => {});
    }
    const n = rollbackNotices.get(e.sender.id) ?? null;
    rollbackNotices.delete(e.sender.id);
    return { rolledBack: n };
  });
  handle(IPC.launchFiles, async (e) => {
    const paths = launchFiles.get(e.sender.id) ?? [];
    launchFiles.delete(e.sender.id);
    return readLaunchFiles(paths);
  });
  handle(IPC.webCheck, () => webUpdater.check());
  handle(IPC.webSizes, () => webUpdater.sizes());
  handle(IPC.webDownload, () => webUpdater.download());
  ipcMain.on(IPC.webCancel, (e) => {
    if (fromApp(e)) webUpdater.cancel();
  });
  handle(IPC.webApply, () => webUpdater.apply());
  handle(IPC.shellCheck, () => shellUpdater.check());
  handle(IPC.shellDownload, () => shellUpdater.download());
  ipcMain.on(IPC.shellCancel, (e) => {
    if (fromApp(e)) shellUpdater.cancel();
  });
  handle(IPC.shellApply, () => shellUpdater.apply());

  // LaTeX sources (§10.8)
  ipcMain.on(IPC.latexNote, (e, p) => {
    if (fromApp(e)) notePdfPath(p);
  });
  const sha = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : "");
  handle(IPC.latexFind, (_e, s) => latexFind(sha(s)));
  handle(IPC.latexChoose, (e, s) => latexChoose(e, sha(s)));
  handle(IPC.latexLoad, async (e, s) => {
    const sel = latexSelected.get(sha(s));
    if (!sel || !isFileSync(sel.main)) return null;
    const project = await loadProject(sel.main);
    for (const [k, v] of latexProjects) if (v.wc === e.sender.id) latexProjects.delete(k);
    const token = randomUUID();
    latexProjects.set(token, { wc: e.sender.id, project });
    return { token, ...project.data };
  });
  handle(IPC.latexWrite, (e, token, edits) => {
    const project = latexProjectFor(e, token);
    if (!project) return { ok: false, code: "no-project", detail: "" };
    return writeEdits(project, Array.isArray(edits) ? (edits as LatexWriteEdit[]) : []);
  });
  handle(IPC.latexWriteComments, (e, token, name, text, original) => {
    const project = latexProjectFor(e, token);
    if (!project) return { ok: false, code: "no-project", detail: "" };
    return writeCommentsFile(project, String(name), String(text), typeof original === "string" ? original : null);
  });
  handle(IPC.latexReadComments, (e, token, name) => {
    const project = latexProjectFor(e, token);
    return project ? readCommentsFile(project, String(name)) : null;
  });

  // AI provider bridge (docs/LLM.md A.2-A.3)
  // Debug log of this process (read by the web app's Debug information dialog)
  handle(IPC.debugShellLog, () => shellLogEntries());
  // Recording switch and level, pushed by the web app (persisted to <userData>/logs/config.json)
  handle(IPC.debugSetLogging, (_e, cfg) => setShellLogConfig((cfg ?? {}) as ShellLogConfig));

  handle(IPC.aiSave, (_e, p) => saveProvider((p ?? {}) as Parameters<typeof saveProvider>[0]));
  handle(IPC.aiRemove, (_e, id) => removeProvider(id));
  handle(IPC.aiKeyed, () => keyedProviders());
  ipcMain.on(IPC.aiRequest, (e, m) => {
    if (!fromApp(e)) return;
    const { id, req } = (m ?? {}) as { id?: unknown; req?: unknown };
    void aiRequest(e.sender, id, req);
  });
  ipcMain.on(IPC.aiAbort, (e, id) => {
    if (fromApp(e)) abortRequest(e.sender.id, id);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Session hardening

const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen", "persistent-storage"]);

function hardenSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details.requestingUrl)));
  ses.setPermissionCheckHandler((_wc, permission, origin) => ALLOWED_PERMISSIONS.has(permission) && origin === `${APP_SCHEME}://${APP_HOST}`);
}

// ---------------------------------------------------------------------------------------------------------
// Lifecycle

app.on("second-instance", (_e, argv, cwd) => {
  // Another launch (e.g. "Open with Flagmark" while running): new window(s), new session(s).
  openPaths(pdfPathsFromArgv(argv, cwd));
});

app.on("open-file", (e, path) => {
  // macOS: Finder "Open with", dock drop. May fire before ready.
  e.preventDefault();
  openPaths([path]);
});

app.on("child-process-gone", (_e, d) => console.error(`pdf-reviewer: child process gone: ${d.type}${d.name ? ` (${d.name})` : ""}, ${d.reason}, exit code ${d.exitCode}`));

app.on("web-contents-created", (_e, wc) => wireWebContents(wc));

// The web app draws its own menubar (§2.1). On Windows / Linux a native menu (even auto-hidden) would appear when Alt
// is pressed and steal the Alt / F10 keys the web menubar uses, so app windows have none. macOS keeps the
// application menu (Cmd+C / Cmd+V / Cmd+Q depend on it).
app.on("browser-window-created", (_e, win) => {
  if (process.platform !== "darwin") win.removeMenu();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (app.isReady() && BrowserWindow.getAllWindows().length === 0) createWindow();
});

async function start(): Promise<void> {
  await app.whenReady();
  store = new WebStore(app.getPath("userData"), embeddedWebDir(), SHELL_API);
  try {
    await store.init();
  } catch (err) {
    dialog.showErrorBox("Flagmark", `The embedded web app is missing or damaged. Please reinstall.\n\n${String(err)}`);
    app.quit();
    return;
  }
  webUpdater = new WebUpdater({
    store,
    shellApi: SHELL_API,
    updateUrl: webUpdateUrl,
    keys: webSigningKeys,
    onProgress: (progress) => broadcast({ kind: "web-progress", progress }),
  });
  shellUpdater = new ShellUpdater((e) =>
    broadcast(e.kind === "progress" ? { kind: "shell-progress", progress: e.progress } : { kind: "shell-downloaded", version: e.version }),
  );
  hardenSession();
  installProtocolHandler(store, {
    onCorrupt: (layerId) => void fallBack(layerId, "corrupt file"),
  });
  installIpc();
  if (devMode() && process.env.PDF_REVIEWER_E2E === "1") {
    // Read-only introspection for e2e-electron/ (unpackaged runs only).
    (globalThis as Record<string, unknown>).__pdfReviewerTest = {
      current: () => ({ id: store.current.id, embedded: store.current.embedded }),
      records: () => [...store.records.values()].map((r) => ({ id: r.id, complete: r.complete, booted: !!r.booted, failed: !!r.failed })),
      blobsDir: () => store.blobsDir,
    };
  }
  openPaths([...pdfPathsFromArgv(process.argv, process.cwd()), ...pendingPaths.splice(0)]);
}

if (gotLock) void start();
