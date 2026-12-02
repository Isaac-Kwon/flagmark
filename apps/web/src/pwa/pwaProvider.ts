// PWA implementation of UpdateProvider (§12.3): checks release-manifest.json, downloads missing blobs into
// the content-addressed cache, switches the active pointer and reloads this session's windows.
import { signal } from "@preact/signals";
import { t } from "../app/i18n";
import { adoptPointer, getMeta, getRecord, switchPointer } from "./appdb";
import { DownloadError, cachedHashes, downloadRelease } from "./download";
import {
  computeSizes,
  isReleaseManifest,
  isUpdate,
  notesBetween,
  releaseDetail,
  releaseId,
  releaseLabel,
  sumSizes,
  type ReleaseManifest,
  type ReleaseRef,
  type VersionRecord,
} from "./manifest";
import { diffPackages, parsePackageList } from "./packages";
import { RUNNING_PACKAGES } from "./runningPackages";
import type { UpdateLayer, UpdateProvider } from "./provider";
import { logEvent } from "../debug/log";
import { announceSwitched, prepareSession, reloadSessionPeers } from "./reloadSync";

const BASE = import.meta.env.BASE_URL;
const MSG = "pdf-reviewer:";

function meta(name: string): string | null {
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? null;
}

/** Release this page runs (from index.html meta). Null in the dev server (no build id). */
export function runningRelease(): ReleaseRef | null {
  const version = meta("app-version");
  const build = meta("app-build");
  if (!version || !build || build.startsWith("__")) return null;
  const released = meta("app-released");
  return { version, build, ...(released && !released.startsWith("__") ? { released } : {}) };
}

// Same version number, different build (a redeploy): the label adds build and deploy time (manifest.ts).
const label = releaseLabel;

export async function swRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration(BASE)) ?? null;
  } catch {
    return null;
  }
}

/** Ask a worker something and wait for its answer (MessageChannel), with a timeout. */
export function askWorker(worker: ServiceWorker | null | undefined, msg: Record<string, unknown>, timeoutMs = 2000): Promise<boolean> {
  if (!worker) return Promise.resolve(false);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(false), timeoutMs);
    ch.port1.onmessage = () => {
      clearTimeout(timer);
      resolve(true);
    };
    try {
      worker.postMessage(msg, [ch.port2]);
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

function waitFor(cond: () => boolean, timeoutMs: number, subscribe: (fn: () => void) => () => void): Promise<boolean> {
  if (cond()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const off = subscribe(() => {
      if (cond()) done(true);
    });
    const timer = setTimeout(() => done(cond()), timeoutMs);
    function done(v: boolean) {
      clearTimeout(timer);
      off();
      resolve(v);
    }
  });
}

export class PwaUpdateProvider implements UpdateProvider {
  readonly running = runningRelease();
  readonly layers = signal<UpdateLayer[]>([]);
  private latest: ReleaseManifest | null = null;
  private abort: AbortController | null = null;
  lastCheck = 0;

  constructor() {
    if (this.running) this.layers.value = [this.blank()];
  }

  private blank(): UpdateLayer {
    return {
      id: "web",
      current: this.running ? this.running.version : "dev",
      currentDetail: this.running ? releaseDetail(this.running) : "dev",
      next: null,
      nextDetail: null,
      phase: "idle",
      notes: [],
      packages: null,
      sizes: null,
      progress: null,
      error: null,
      readyElsewhere: false,
      finalAction: "reload",
    };
  }

  private get web(): UpdateLayer {
    return this.layers.peek()[0] ?? this.blank();
  }

  private patch(p: Partial<UpdateLayer>): void {
    this.layers.value = [{ ...this.web, ...p }];
  }

  private busy(): boolean {
    const ph = this.web.phase;
    return ph === "downloading" || ph === "applying";
  }

  async check(opts: { manual?: boolean } = {}): Promise<void> {
    const running = this.running;
    if (!running || this.busy()) return;
    this.lastCheck = Date.now();
    const before = this.web;
    if (opts.manual) this.patch({ phase: "checking", error: null });
    const reg = await swRegistration();
    reg?.update().catch(() => {}); // a changed sw.js is installed and then waits (§12.3 step 1)
    try {
      const res = await fetch(`${BASE}release-manifest.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m: unknown = await res.json();
      if (!isReleaseManifest(m)) throw new Error("invalid release manifest");
      if (this.busy()) return;
      this.latest = m;
      if (!isUpdate(m, running)) {
        this.patch({ ...this.blank(), phase: "uptodate" });
        // This window runs the live release, but the pointer may still name an older one (the page came from
        // the network, e.g. a hard reload): adopt it, or every normal reload and popup would get the old one.
        if (releaseId(m) === releaseId(running)) void this.adopt(m);
        return;
      }
      const id = releaseId(m);
      const [rec, active] = await Promise.all([getRecord(id).catch(() => undefined), getMeta<string>("active").catch(() => undefined)]);
      const readyElsewhere = active === id;
      this.patch({
        next: label(m, running),
        current: label(running, m),
        nextDetail: releaseDetail(m),
        phase: readyElsewhere || rec?.complete ? "ready" : "available",
        readyElsewhere,
        error: null,
        progress: null,
        notes: notesBetween(m.notes ?? [], running.version, m.version),
        packages: diffPackages(RUNNING_PACKAGES, parsePackageList(m.packages)),
      });
    } catch (err) {
      if (opts.manual) this.patch({ phase: "error", error: t("update.checkFailed", "Could not check for updates: {msg}", { msg: String((err as Error)?.message ?? err) }) });
      else if (before.phase === "checking") this.patch({ phase: "idle" });
    }
  }

  /** Another window switched the pointer to `id`: this window only needs a reload (§12.3 step 5). */
  noteSwitched(id: string): void {
    if (!this.running || releaseId(this.running) === id) return;
    void this.check();
  }

  private async currentRecord(): Promise<VersionRecord | null> {
    if (!this.running) return null;
    const own = await getRecord(releaseId(this.running)).catch(() => undefined);
    if (own) return own;
    const active = await getMeta<string>("active").catch(() => undefined);
    return (active && (await getRecord(active).catch(() => undefined))) || null;
  }

  async refreshDetails(): Promise<void> {
    const m = this.latest;
    if (!this.web.next) {
      // No update: only the running release's size (shown in the modal).
      if (this.web.sizes?.current != null) return;
      const cur = await this.currentRecord().catch(() => null);
      if (cur && !this.web.next) {
        const n = sumSizes(cur.files);
        this.patch({ sizes: { current: n, after: n, download: 0, downloadGz: 0, downloadFiles: 0 } });
      }
      return;
    }
    if (!m) return;
    try {
      const [cur, have] = await Promise.all([this.currentRecord(), cachedHashes(m)]);
      this.patch({ sizes: computeSizes(m, cur, have) });
    } catch {
      /* sizes stay unknown */
    }
  }

  async download(): Promise<void> {
    const m = this.latest;
    if (!m || this.busy()) return;
    const reg = await swRegistration();
    if (!reg?.active || typeof caches === "undefined") {
      // No service worker (unsupported browser / first visit still installing): a reload loads the new version.
      this.patch({ phase: "ready" });
      return;
    }
    const abort = new AbortController();
    this.abort = abort;
    this.patch({ phase: "downloading", error: null, progress: { bytes: 0, total: this.web.sizes?.download ?? 0, files: 0, filesTotal: 0 } });
    try {
      await downloadRelease(m, { signal: abort.signal, onProgress: (progress) => this.patch({ progress }) });
      await this.prepareWorker(reg, m);
      this.patch({ phase: "ready", progress: null });
    } catch (err) {
      const cancelled = abort.signal.aborted || (err as Error)?.name === "AbortError";
      this.patch({
        phase: cancelled ? "available" : "error",
        progress: null,
        error: cancelled
          ? null
          : t("update.downloadFailed", "Download failed ({path}: {msg}). The current version keeps working; try again later.", {
              path: err instanceof DownloadError ? err.path : "-",
              msg: String((err as Error)?.message ?? err),
            }),
      });
    } finally {
      this.abort = null;
      await this.refreshDetails();
    }
  }

  /** sw.js changed in the new release: let the browser install the new worker now; it waits (§12.3 step 4). */
  private async prepareWorker(reg: ServiceWorkerRegistration, m: ReleaseManifest, againstId?: string): Promise<void> {
    const cur = againstId ? await getRecord(againstId).catch(() => undefined) : await this.currentRecord();
    const next = m.files.find((f) => f.path === "sw.js")?.sha256;
    if (!cur || !next || cur.files["sw.js"]?.sha256 === next) return;
    await reg.update().catch(() => {});
    const settled = () => !reg.installing && !!reg.waiting;
    await waitFor(settled, 15000, (fn) => {
      const iv = setInterval(fn, 250);
      return () => clearInterval(iv);
    });
  }

  private adopting: Promise<void> | null = null;

  /** Cache the release this window runs (`m`) and make it active, quietly (§12.3 "실행 중인 최신 버전 채택"). */
  adopt(m: ReleaseManifest): Promise<void> {
    this.adopting ??= this.doAdopt(m).finally(() => (this.adopting = null));
    return this.adopting;
  }

  private async doAdopt(m: ReleaseManifest): Promise<void> {
    const id = releaseId(m);
    const reg = await swRegistration();
    // No worker yet: its first install downloads the live release and creates the pointer itself.
    if (!reg?.active || typeof caches === "undefined") return;
    const active = await getMeta<string>("active").catch(() => undefined);
    if (!active || active === id) return;
    try {
      await downloadRelease(m, { signal: new AbortController().signal, onProgress: () => {} });
      // The new release's sw.js must be installed (and is activated below) before the pointer moves.
      await this.prepareWorker(reg, m, active);
      if (!(await adoptPointer(id))) return;
      await askWorker(reg.active, { type: `${MSG}invalidate` });
      await this.activateWaiting(reg);
      // Other windows on the old release now see "new version ready" (they reload when the user wants).
      announceSwitched(id);
    } catch (err) {
      console.warn("pdf-reviewer: could not adopt the running release", err);
    }
  }

  /** A new sw.js waits: activate it now and let it reload its view of the pointer. */
  private async activateWaiting(reg: ServiceWorkerRegistration): Promise<void> {
    if (!reg.waiting) return;
    const waiting = reg.waiting;
    await askWorker(waiting, { type: `${MSG}skip-waiting` }, 3000);
    await waitFor(() => waiting.state === "activated" || waiting.state === "redundant", 3000, (fn) => {
      waiting.addEventListener("statechange", fn);
      return () => waiting.removeEventListener("statechange", fn);
    });
    await askWorker(reg.active, { type: `${MSG}invalidate` });
  }

  cancel(): void {
    this.abort?.abort();
  }

  async apply(): Promise<void> {
    const m = this.latest;
    if (this.web.phase !== "ready" || !m) return;
    this.patch({ phase: "applying" });
    try {
      // 1. Same-session windows flush notes and stash the PDF (§7.1).
      await prepareSession();
      const reg = await swRegistration();
      if (reg?.active && !this.web.readyElsewhere) {
        // 2. Switch the pointer (previous release kept for rollback), let the worker drop its cached view.
        const id = releaseId(m);
        await switchPointer(id);
        await askWorker(reg.active, { type: `${MSG}invalidate` });
        // 3. A new sw.js waits: activate it now.
        await this.activateWaiting(reg);
        announceSwitched(id);
      }
      // 4. Reload this session's windows (§12.3 step 5). Other sessions only get the "ready" badge.
      logEvent("info", "app", "update applied, reloading");
      reloadSessionPeers();
      location.reload();
    } catch (err) {
      this.patch({ phase: "error", error: t("update.applyFailed", "Could not switch to the new version: {msg}", { msg: String((err as Error)?.message ?? err) }) });
    }
  }
}
