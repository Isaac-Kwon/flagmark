// C2 update system (§12.3, §12.8 C2 items 2, 4, 5, 6). A "new release" is simulated by intercepting
// release-manifest.json and the new files' download URLs (`?pr-dl=<sha>`) with Playwright routes:
// the new release = the current one with a changed index.html (new app-version / app-build meta) plus one
// extra asset, so the expected download size is exactly those two files.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

interface RFile {
  path: string;
  sha256: string;
  size: number;
  gz: number;
}
interface Manifest {
  version: string;
  build: string;
  notes: { version: string; en: string; ko: string }[];
  files: RFile[];
  [k: string]: unknown;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const describe = (path: string, b: Buffer): RFile => ({ path, sha256: sha(b), size: b.length, gz: gzipSync(b).length });

interface FakeRelease {
  current: Manifest;
  next: Manifest;
  bodies: Map<string, Buffer>;
  currentId: string;
  nextId: string;
  /** Sizes the modal must show. */
  expected: { current: number; after: number; download: number; gz: number };
}

async function fakeRelease(
  request: APIRequestContext,
  opts: { version: string; broken?: boolean; base?: FakeRelease },
): Promise<FakeRelease> {
  // Based on the real build, or on an earlier fake release (consecutive updates).
  const current = opts.base ? opts.base.next : ((await (await request.get("release-manifest.json")).json()) as Manifest);
  const html = opts.base ? opts.base.bodies.get("index.html")!.toString() : ((await (await request.get("index.html")).text()) as string);
  const build = sha(Buffer.from(opts.version + Date.now() + Math.random())).slice(0, 12);
  // Files of the base fake release stay downloadable (they are part of the new one, too).
  const bodies = new Map<string, Buffer>([...(opts.base?.bodies ?? [])].filter(([p]) => p !== "index.html"));
  const extraPath = `assets/extra-test.${build}.js`;
  // Pseudo-random filler so the gzip estimate differs from the raw size.
  let filler = "";
  for (let i = 0; i < 4000; i++) filler += ((i * 7919) % 10007).toString(36) + ",";
  bodies.set(extraPath, Buffer.from(`// update test filler\nexport const filler = "${filler}";\n`));
  let newHtml = html
    .replace(/(<meta name="app-version" content=")[^"]*"/, `$1${opts.version}"`)
    .replace(/(<meta name="app-build" content=")[^"]*"/, `$1${build}"`);
  if (opts.broken) {
    const brokenPath = `assets/broken-test.${build}.js`;
    bodies.set(brokenPath, Buffer.from(`throw new Error("boot failure test");\n`));
    newHtml = newHtml.replace(/assets\/app-core\.[^"]+\.js/, brokenPath);
  }
  expect(newHtml).toContain(`content="${build}"`);
  bodies.set("index.html", Buffer.from(newHtml));
  const byPath = new Map(current.files.map((f) => [f.path, f]));
  for (const [p, b] of bodies) byPath.set(p, describe(p, b));
  const files = [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  const fresh = new Set(current.files.map((f) => f.sha256));
  const newFiles = files.filter((f) => !fresh.has(f.sha256));
  const next: Manifest = {
    ...current,
    version: opts.version,
    build,
    notes: [
      { version: opts.version, en: `Release ${opts.version} notes`, ko: `${opts.version} 릴리스 노트` },
      ...(opts.base ? [] : [{ version: "8.5.0", en: "Skipped release notes", ko: "건너뛴 릴리스 노트" }]),
      ...current.notes,
    ],
    // Package changes shown in the modal: preact re-versioned, one package added.
    packages: [
      ...((current.packages as string[] | undefined) ?? []).map((p) => (p.startsWith("preact@") ? "preact@99.0.0" : p)),
      "zz-new-package@1.0.0",
    ].sort(),
    files,
  };
  return {
    current,
    next,
    bodies,
    currentId: `${current.version}+${current.build}`,
    nextId: `${opts.version}+${build}`,
    expected: {
      current: current.files.reduce((n, f) => n + f.size, 0),
      after: files.reduce((n, f) => n + f.size, 0),
      download: newFiles.reduce((n, f) => n + f.size, 0),
      gz: newFiles.reduce((n, f) => n + f.gz, 0),
    },
  };
}

/** Serve `r` as the live release. `fail` makes those paths fail like a dropped connection. */
async function serveRelease(context: BrowserContext, r: FakeRelease, fail: Set<string> = new Set()) {
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.route(/\/pdf-reviewer\/release-manifest\.json(\?|$)/, (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(r.next) }),
  );
  await context.route(/\/pdf-reviewer\/[^?]+\?pr-dl=/, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^\/pdf-reviewer\//, ""));
    const body = r.bodies.get(path);
    if (!body) return route.fallback();
    if (fail.has(path)) return route.abort("internetdisconnected");
    const type = path.endsWith(".html") ? "text/html" : "text/javascript";
    return route.fulfill({ contentType: type, body });
  });
}

/** Snapshot of IndexedDB "pdf-reviewer-app" (null until the service worker created it). */
function appDb(page: Page) {
  return page.evaluate(async () => {
    const dbs = (await indexedDB.databases?.()) ?? [];
    if (!dbs.some((d) => d.name === "pdf-reviewer-app")) return null;
    return await new Promise<Record<string, any>>((resolve, reject) => {
      const r = indexedDB.open("pdf-reviewer-app");
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains("meta")) {
          db.close();
          resolve({});
          return;
        }
        const tx = db.transaction(["meta", "versions"]);
        const out: Record<string, any> = {};
        for (const k of ["active", "previous", "pending", "rolledBack"]) {
          tx.objectStore("meta").get(k).onsuccess = (e) => (out[k] = (e.target as IDBRequest).result ?? null);
        }
        tx.objectStore("versions").getAll().onsuccess = (e) =>
          (out.versions = ((e.target as IDBRequest).result as any[]).map((v) => ({
            id: v.id,
            complete: v.complete,
            booted: !!v.booted,
            failed: !!v.failed,
            files: Object.keys(v.files).length,
          })));
        tx.oncomplete = () => {
          db.close();
          resolve(out);
        };
      };
    });
  });
}

/** Wait for the first-visit install (all files downloaded, pointer created), then become controlled. */
async function installed(page: Page) {
  await page.goto("./");
  await expect.poll(async () => (await appDb(page))?.active ?? null, { timeout: 60_000 }).not.toBeNull();
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  }).toPass({ timeout: 20_000 });
}

/** Playwright routes do not see requests of service-worker-controlled pages in WebKit, so the simulated
 * release can only be served in Chromium. The first-visit test runs in both. */
function chromiumOnly(browserName: string) {
  test.skip(browserName !== "chromium", "release simulation needs route interception under a service worker (Chromium)");
}

const appVersion = (page: Page) => page.locator('meta[name="app-version"]').getAttribute("content");

/** File ▸ Settings… scrolled to the Updates section. */
async function openUpdatesSection(page: Page) {
  await runMenu(page, "file", "file.settings");
  await page.getByTestId("set-updates").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("set-updates")).toBeInViewport();
}

/** Settings ▸ Updates: [Check for updates], then the "Update" button opens the update modal. */
async function checkAndOpenModal(page: Page) {
  await openUpdatesSection(page);
  await page.getByTestId("update-check").click();
  await page.getByTestId("update-button").click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByTestId("update-modal")).toBeVisible();
}

/** Check, download and click Reload in `page`; resolves once `page` runs `version`. */
async function updateVia(page: Page, version: string) {
  await checkAndOpenModal(page);
  const modal = page.getByTestId("update-modal");
  await expect(modal.getByTestId("update-next")).toHaveText(version);
  await modal.getByTestId("update-start").click();
  await modal.getByTestId("update-apply").click({ timeout: 30_000 });
  await expect.poll(() => appVersion(page), { timeout: 30_000 }).toBe(version);
}

async function cachedBlobs(page: Page): Promise<Set<string>> {
  const keys = await page.evaluate(async () => (await (await caches.open("pdf-reviewer-assets")).keys()).map((r) => r.url));
  return new Set(keys.map((k) => k.slice(k.lastIndexOf("/") + 1)));
}

/** The network (not the service worker) answers navigations with `r`'s index.html: what a hard reload gets
 * after a deploy. Requests the worker itself makes to the network are routed too (Chromium). */
async function serveNetworkIndex(context: BrowserContext, r: FakeRelease) {
  await context.route(
    (url) => url.pathname === "/pdf-reviewer/" || url.pathname === "/pdf-reviewer/index.html",
    (route) => route.fulfill({ contentType: "text/html", body: r.bodies.get("index.html")! }),
  );
}

/** Ctrl+Shift+R: reload bypassing the HTTP cache and the service worker. */
async function hardReload(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.detach();
  await page.waitForLoadState("load");
}

test.describe("PWA update (C2)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("first visit stores content-addressed blobs and a version pointer", async ({ page, request }) => {
    await installed(page);
    const m = (await (await request.get("release-manifest.json")).json()) as Manifest;
    const db = await appDb(page);
    expect(db!.active).toBe(`${m.version}+${m.build}`);
    expect(db!.versions).toEqual([{ id: db!.active, complete: true, booted: true, failed: false, files: m.files.length }]);
    const caches = await page.evaluate(async (base) => {
      const c = await self.caches.open("pdf-reviewer-assets");
      return { names: await self.caches.keys(), keys: (await c.keys()).map((r) => r.url.slice(location.origin.length + base.length)) };
    }, "/pdf-reviewer/");
    expect(caches.names).toEqual(["pdf-reviewer-assets"]);
    expect(caches.keys.every((k) => /^__blob\/[0-9a-f]{64}$/.test(k))).toBe(true);
    expect(new Set(caches.keys).size).toBe(new Set(m.files.map((f) => f.sha256)).size);
    // Settings ▸ Updates: version · build · deploy time; "up to date" only as the answer to a check there.
    await page.goto("./");
    await openUpdatesSection(page);
    const current = page.getByTestId("update-current-release");
    await expect(current).toContainText(`${m.version} · ${m.build.slice(0, 7)} · `);
    await expect(current).toHaveText(/ · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await expect(page.getByTestId("update-status")).not.toHaveAttribute("data-state", "uptodate");
    await page.getByTestId("update-check").click();
    await expect(page.getByTestId("update-status")).toHaveAttribute("data-state", "uptodate");
    await expect(page.getByTestId("update-status")).toContainText(`latest version (${m.version} · ${m.build.slice(0, 7)}`);
    await page.keyboard.press("Escape");
    await expect(page.getByText(/latest version/)).toHaveCount(0);
    // Help ▸ Check for updates… opens the update modal (not Settings), checks and answers there.
    await runMenu(page, "help", "help.updates");
    const modal = page.getByTestId("update-modal");
    await expect(modal).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
    await expect(modal.getByTestId("update-status")).toHaveAttribute("data-state", "uptodate");
    await expect(modal.getByTestId("update-status")).toContainText(`latest version (${m.version} · ${m.build.slice(0, 7)}`);
    // The table is always there: versions, status, current size, progress; plus a check button and the last check.
    await expect(modal.getByTestId("update-current")).toHaveText(m.version);
    await expect(modal.getByTestId("upd-layer-status")).toHaveText("Up to date");
    await expect(modal.getByTestId("upd-size-current")).toHaveAttribute("data-bytes", /^\d+$/);
    await expect(modal.getByTestId("update-progress").locator("progress")).toBeVisible();
    await expect(modal.getByTestId("update-last-check")).not.toContainText("never");
    await modal.getByTestId("update-modal-check").click();
    await expect(modal.getByTestId("update-status")).toHaveAttribute("data-state", "uptodate");
    await modal.getByTestId("update-later").click();
    await expect(modal).toHaveCount(0);
    // Navigation with a query is answered with the active index.html (§12.3).
    await page.goto("./?pane=notes&session=not-a-real-session-123");
    expect(await appVersion(page)).toBe(m.version);
  });

  test("Settings ▸ Updates, modal sizes, download, reload restores PDF + page + notes", async ({ page, context, request, browserName }) => {
    chromiumOnly(browserName);
    await installed(page);
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    const ta = page.locator("textarea.notes-editor");
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(page.locator(".notes-page")).toHaveText(/^2p/);
    await ta.fill("note typed right before the update");

    const r = await fakeRelease(request, { version: "9.0.0" });
    await serveRelease(context, r);
    // Settings ▸ Updates: check, the status names the new release, its button opens the modal.
    await openUpdatesSection(page);
    await page.getByTestId("update-check").click();
    await expect(page.getByTestId("update-status")).toHaveAttribute("data-state", "available");
    await expect(page.getByTestId("update-status")).toContainText(`Update available: 9.0.0 · ${r.next.build.slice(0, 7)}`);
    await expect(page.getByTestId("update-button")).toHaveText("Update");
    await page.getByTestId("update-button").click();
    const modal = page.getByTestId("update-modal");
    await expect(modal.getByTestId("update-next")).toHaveText("9.0.0");
    await expect(modal.getByTestId("update-current")).toHaveText(r.current.version);
    // Notes of every skipped version, in the UI language (en here).
    await expect(modal.getByTestId("update-notes")).toContainText("Release 9.0.0 notes");
    await expect(modal.getByTestId("update-notes")).toContainText("Skipped release notes");
    // npm packages added / re-versioned against the running build's compiled-in list.
    const pkgs = modal.getByTestId("update-packages");
    await expect(pkgs).toHaveAttribute("data-count", "2");
    await expect(pkgs.locator('li[data-kind="added"]')).toContainText("zz-new-package");
    await expect(pkgs.locator('li[data-kind="changed"]')).toContainText(/preact\s*[\d.]+ → 99\.0\.0/);
    await expect(modal.getByTestId("upd-size-current")).toHaveAttribute("data-bytes", String(r.expected.current));
    await expect(modal.getByTestId("upd-size-after")).toHaveAttribute("data-bytes", String(r.expected.after));
    await expect(modal.getByTestId("upd-size-download")).toHaveAttribute("data-bytes", String(r.expected.download));
    await expect(modal.getByTestId("upd-size-gz")).toHaveAttribute("data-bytes", String(r.expected.gz));
    await modal.getByTestId("update-later").click();
    await expect(modal).toHaveCount(0);

    // The menubar's "Update" button (right end), a dot on Help and the Settings gear. Both reopen the modal.
    await expect(page.locator("[data-testid=update-button], [data-testid=update-check]")).toHaveCount(0);
    await expect(page.getByTestId("menubar-update")).toHaveText("Update");
    await expect(page.locator('.menubar-item[data-menu="help"] .menu-dot')).toBeVisible();
    await expect(page.getByTestId("notes-settings")).toHaveClass(/has-update-dot/);
    await page.getByTestId("menubar-update").click();
    await expect(modal).toBeVisible();
    await modal.getByTestId("update-later").click();
    await page.keyboard.press("Alt+u");
    await expect(modal).toBeVisible();
    await modal.getByTestId("update-start").click();
    await expect(modal.getByTestId("update-apply")).toBeVisible({ timeout: 30_000 });
    expect((await appDb(page))!.versions.find((v: { id: string }) => v.id === r.nextId)).toMatchObject({ complete: true });

    await modal.getByTestId("update-apply").click();
    await expect.poll(() => appVersion(page), { timeout: 30_000 }).toBe("9.0.0");
    // Restored after the reload: same PDF, same page, the note typed just before.
    await expect(page.locator(".notes-page")).toHaveText(/^2p/, { timeout: 20_000 });
    await expect(page.locator("textarea.notes-editor")).toHaveValue("note typed right before the update");
    await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
    // Booted: the pending switch is cleared, the previous release is kept for rollback.
    await expect.poll(async () => (await appDb(page))!.pending, { timeout: 10_000 }).toBeNull();
    const db = await appDb(page);
    expect(db!.active).toBe(r.nextId);
    expect(db!.previous).toBe(r.currentId);
    // The PDF stash was deleted after the restore (§7.1).
    const stash = await page.evaluate(async () => {
      const names: string[] = [];
      try {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("pdf-reviewer-stash");
        for await (const k of (dir as any).keys()) names.push(k);
      } catch {
        /* no directory */
      }
      return { names, mark: sessionStorage.getItem("pdf-reviewer:update-restore") };
    });
    expect(stash).toEqual({ names: [], mark: null });
    // No update is offered any more.
    await expect(page.locator(".menu-dot, .has-update-dot")).toHaveCount(0);
    await expect(page.getByTestId("menubar-update")).toHaveCount(0);
  });

  test("hourly background check shows the Update button at the right end of the menubar", async ({ page, context, request, browserName }) => {
    chromiumOnly(browserName);
    await page.clock.install();
    await installed(page);
    // Let the start-up check finish against the real (current) release first.
    const startup = page.waitForResponse((res) => res.url().includes("release-manifest.json"));
    await page.reload();
    await startup;
    await expect(page.getByTestId("menubar")).toBeVisible();
    const r = await fakeRelease(request, { version: "9.5.0" });
    await serveRelease(context, r);
    // A newer release is out, but nothing checked yet: no button.
    await page.clock.runFor(10_000);
    await expect(page.getByTestId("menubar-update")).toHaveCount(0);
    // An hour later the periodic check finds it.
    await page.clock.fastForward("01:01:00");
    const btn = page.getByTestId("menubar-update");
    await expect(btn).toHaveText("Update", { timeout: 15_000 });
    const [b, bar] = await Promise.all([btn.boundingBox(), page.getByTestId("menubar").boundingBox()]);
    expect(bar!.x + bar!.width - (b!.x + b!.width)).toBeLessThan(16);
    await btn.click();
    await expect(page.getByTestId("update-modal").getByTestId("update-next")).toHaveText("9.5.0");
  });

  test("interrupted download keeps the old version working and resumes with the missing files only", async ({ page, context, request, issues, browserName }) => {
    chromiumOnly(browserName);
    // Network failure simulated by aborting the new asset's download (and a real offline reload).
    issues.allow.push(/ERR_INTERNET_DISCONNECTED/);
    await installed(page);
    const r = await fakeRelease(request, { version: "9.1.0" });
    const extra = [...r.bodies.keys()].find((p) => p.startsWith("assets/extra-test"))!;
    await serveRelease(context, r, new Set([extra]));
    await checkAndOpenModal(page);
    const modal = page.getByTestId("update-modal");
    await modal.getByTestId("update-start").click();
    await expect(modal.getByTestId("update-error")).toContainText(extra, { timeout: 30_000 });
    await expect(modal.getByTestId("update-start")).toHaveText("Retry");
    // index.html was downloaded before the failure and is kept: only the extra asset is left.
    await expect(modal.getByTestId("upd-size-download")).toHaveAttribute("data-bytes", String(r.bodies.get(extra)!.length));

    // The old version keeps working, also offline.
    await context.setOffline(true);
    await page.reload();
    expect(await appVersion(page)).toBe(r.current.version);
    await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
    await context.setOffline(false);
    expect((await appDb(page))!.active).toBe(r.currentId);

    // Network back: the retry downloads only what is missing.
    await serveRelease(context, r);
    await checkAndOpenModal(page);
    await expect(modal.getByTestId("upd-size-download")).toHaveAttribute("data-bytes", String(r.bodies.get(extra)!.length));
    const downloads: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("?pr-dl=")) downloads.push(new URL(req.url()).pathname);
    });
    await modal.getByTestId("update-start").click();
    await expect(modal.getByTestId("update-apply")).toBeVisible({ timeout: 30_000 });
    expect(downloads).toEqual([`/pdf-reviewer/${extra}`]);
  });

  test("reload switches the whole session (main + detached window) and leaves other sessions alone", async ({ page, context, request, browserName }) => {
    chromiumOnly(browserName);
    await installed(page);
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    // Detach the Notes pane: main shows the PDF, the popup holds Notes and the update button.
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const notesWin = await popupP;
    await expect(notesWin.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    await notesWin.locator("textarea.notes-editor").fill("typed in the detached window");
    // Another tab = another session (open screen).
    const other = await context.newPage();
    await other.goto("./");
    await other.evaluate(() => ((window as unknown as { __notReloaded: boolean }).__notReloaded = true));

    const r = await fakeRelease(request, { version: "9.3.0" });
    await serveRelease(context, r);
    await updateVia(notesWin, "9.3.0");
    await expect.poll(() => appVersion(page), { timeout: 30_000 }).toBe("9.3.0");
    // The session reconnects: the detached window gets the restored document and its notes back.
    await expect(notesWin.locator("textarea.notes-editor")).toHaveValue("typed in the detached window", { timeout: 20_000 });
    await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
    // The other session was not reloaded; it only shows that a new version is ready.
    expect(await other.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded)).toBe(true);
    expect(await appVersion(other)).toBe(r.current.version);
    await expect(other.locator('.menubar-item[data-menu="help"] .menu-dot')).toBeVisible({ timeout: 10_000 });
    await openUpdatesSection(other);
    await expect(other.getByTestId("update-button")).toHaveText("New version ready");
    await other.getByTestId("update-button").click();
    await other.getByTestId("update-apply").click();
    await expect.poll(() => appVersion(other), { timeout: 30_000 }).toBe("9.3.0");
  });


  test("a hard reload into a newer deployed release adopts it: normal reloads and popups stay on it", async ({ page, context, request, browserName }) => {
    chromiumOnly(browserName);
    await installed(page);
    const r = await fakeRelease(request, { version: "9.6.0" });
    await serveRelease(context, r);
    await serveNetworkIndex(context, r);
    // A normal reload keeps the pinned release (updates are the user's choice, §12.3) ...
    await page.reload();
    expect(await appVersion(page)).toBe(r.current.version);
    // ... a hard reload runs the deployed one from the network, which then becomes the active release.
    await hardReload(page);
    expect(await appVersion(page)).toBe("9.6.0");
    await expect.poll(async () => (await appDb(page))!.active, { timeout: 30_000 }).toBe(r.nextId);
    const db = await appDb(page);
    expect(db!.pending).toBeNull();
    expect(db!.previous).toBe(r.currentId);
    expect(db!.versions.find((v: { id: string }) => v.id === r.nextId)).toMatchObject({ complete: true, booted: true });
    // From now on the worker serves it: offline, too.
    await context.setOffline(true);
    await page.reload();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    expect(await appVersion(page)).toBe("9.6.0");
    await context.setOffline(false);
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const notesWin = await popupP;
    await expect(notesWin.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    expect(await appVersion(notesWin)).toBe("9.6.0");
    // No update is offered: the running release is the live one.
    await expect(page.locator(".menu-dot, .has-update-dot")).toHaveCount(0);
  });

  test("popups run their main window's release, also before that release is cached", async ({ page, context, request, issues, browserName }) => {
    chromiumOnly(browserName);
    issues.allow.push(/ERR_INTERNET_DISCONNECTED/);
    await installed(page);
    const r = await fakeRelease(request, { version: "9.7.0" });
    const extra = [...r.bodies.keys()].find((p) => p.startsWith("assets/extra-test"))!;
    // The quiet download of the running release fails: the pointer stays on the old release.
    await serveRelease(context, r, new Set([extra]));
    await serveNetworkIndex(context, r);
    await hardReload(page);
    expect(await appVersion(page)).toBe("9.7.0");
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    expect((await appDb(page))!.active).toBe(r.currentId);

    // The detached window opens on main's release (?pr-rel=, answered from the network) ...
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const notesWin = await popupP;
    await expect(notesWin.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    expect(await appVersion(notesWin)).toBe("9.7.0");
    expect(new URL(notesWin.url()).searchParams.has("pr-rel")).toBe(false);
    await notesWin.locator("textarea.notes-editor").fill("typed in the popup");
    // ... and after a plain reload (the worker answers with the old pointer) it follows main again.
    await notesWin.reload();
    await expect.poll(() => appVersion(notesWin), { timeout: 20_000 }).toBe("9.7.0");
    await expect(notesWin.locator("textarea.notes-editor")).toHaveValue("typed in the popup", { timeout: 20_000 });
    await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached();
  });

  test("after two updates the oldest release and its unique blobs are deleted", async ({ page, context, request, browserName }) => {
    chromiumOnly(browserName);
    await installed(page);
    const r1 = await fakeRelease(request, { version: "9.4.0" });
    await serveRelease(context, r1);
    await updateVia(page, "9.4.0");
    const r2 = await fakeRelease(request, { version: "9.5.0", base: r1 });
    await serveRelease(context, r2);
    await updateVia(page, "9.5.0");
    // Previous (9.4.0) is kept for rollback; the original release is not used by any window any more.
    await expect
      .poll(async () => ((await appDb(page))!.versions as { id: string }[]).map((v) => v.id).sort(), { timeout: 15_000 })
      .toEqual([r1.nextId, r2.nextId].sort());
    const blobs = await cachedBlobs(page);
    const originalIndex = r1.current.files.find((f) => f.path === "index.html")!.sha256;
    expect(blobs.has(originalIndex)).toBe(false);
    for (const f of r2.next.files) expect(blobs.has(f.sha256), f.path).toBe(true);
    for (const f of r1.next.files) expect(blobs.has(f.sha256), f.path).toBe(true);
  });

  test("a release that fails to boot is rolled back automatically", async ({ page, context, request, issues, browserName }) => {
    chromiumOnly(browserName);
    issues.allow.push(/boot failure test/);
    await installed(page);
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    const r = await fakeRelease(request, { version: "9.2.0", broken: true });
    await serveRelease(context, r);
    await checkAndOpenModal(page);
    const modal = page.getByTestId("update-modal");
    await modal.getByTestId("update-start").click();
    await modal.getByTestId("update-apply").click({ timeout: 30_000 });
    // The broken release never says "booted"; after 15 s the worker restores the previous pointer and
    // reloads the window, which then explains what happened.
    await expect(page.locator(".status--error")).toContainText("did not start correctly", { timeout: 45_000 });
    expect(await appVersion(page)).toBe(r.current.version);
    const db = await appDb(page);
    expect(db!.active).toBe(r.currentId);
    expect(db!.pending).toBeNull();
    expect(db!.versions.find((v: { id: string }) => v.id === r.nextId)).toMatchObject({ failed: true });
    // The stashed PDF is restored by the old version.
    await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
  });
});
