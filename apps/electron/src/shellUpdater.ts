// E1: shell (installer) update with electron-updater's GitHub provider (spec §12.4 "셸 업데이트").
// autoDownload is off: the update modal starts the download ([Update] -> progress -> [Restart]). Where the
// platform cannot update itself (unsigned macOS, deb/rpm, Windows run from an unzipped folder instead of the NSIS
// installer) the modal offers [Open download page] (the GitHub Release of the new version) instead.
//
// electron-updater is loaded lazily: an unpackaged run (or a build without the module) reports "unavailable"
// instead of failing to start. GitHub Releases of this repository hold only shell releases (`v*` tags, §12.6).
import { app, net, shell } from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { compareVersions } from "../../web/src/pwa/manifest";
import { parsePackageList } from "../../web/src/pwa/packages";
import { GITHUB_OWNER, GITHUB_REPO, RELEASES_URL, macSigned, shellPackageList } from "./config";
import type { ActionResult, ShellProgress, ShellUpdateCheck } from "./shellApi";

/** The parts of electron-updater's AppUpdater used here. */
interface AppUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  logger: unknown;
  setFeedURL(options: unknown): void;
  checkForUpdates(): Promise<{ updateInfo: { version: string; files?: { size?: number }[] } } | null>;
  downloadUpdate(token?: unknown): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: "download-progress", fn: (p: { transferred: number; total: number }) => void): unknown;
  on(event: "update-downloaded", fn: (info: { version: string }) => void): unknown;
  on(event: "error", fn: (err: Error) => void): unknown;
}

interface UpdaterModule {
  autoUpdater: AppUpdaterLike;
  CancellationToken: new () => { cancel(): void };
}

function loadUpdaterModule(): UpdaterModule | null {
  try {
    // Resolved by the bundler when the module is installed (scripts/build.mjs), external otherwise.
    return require("electron-updater") as UpdaterModule;
  } catch {
    return null;
  }
}

/**
 * Windows: only an NSIS installation can update itself. An unzipped `win-unpacked` folder (or a portable exe)
 * carries the same app-update.yml, so the marker is the uninstaller NSIS writes next to the executable
 * (electron-builder's default name `Uninstall ${productName}.exe`).
 */
function nsisInstalled(): boolean {
  return existsSync(join(dirname(process.execPath), `Uninstall ${app.getName()}.exe`));
}

/** Whether this installation can replace itself; otherwise the modal opens the GitHub Release page. */
function canSelfUpdate(): boolean {
  if (process.platform === "darwin") return macSigned(); // Squirrel.Mac refuses unsigned apps
  if (process.platform === "linux") return !!process.env.APPIMAGE; // deb/rpm: no auto-update (§12.4)
  return nsisInstalled(); // unsigned NSIS installers still update (SmartScreen may warn)
}

/** Name of the Release asset with the shell's package list (written by scripts/build.mjs, uploaded by release-shell.yml). */
export const SHELL_PACKAGES_ASSET = "shell-packages.json";

/**
 * Package list of shell release `version` (GitHub Release asset), or null when it is missing or invalid.
 * Display only: it comes from the same Release as the installer electron-updater verifies and installs.
 */
async function fetchShellPackages(version: string): Promise<string[] | null> {
  try {
    const url = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/v${version}/${SHELL_PACKAGES_ASSET}`;
    const res = await net.fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 512 * 1024 ? null : parsePackageList(JSON.parse(text));
  } catch {
    return null;
  }
}

export class ShellUpdater {
  private mod: UpdaterModule | null | undefined;
  private available: { version: string; size: number | null } | null = null;
  private downloaded: string | null = null;
  private token: { cancel(): void } | null = null;
  /** Package lists fetched per shell version (a Release asset does not change once published). */
  private packages = new Map<string, string[]>();

  constructor(private readonly onEvent: (e: { kind: "progress"; progress: ShellProgress } | { kind: "downloaded"; version: string }) => void) {}

  private updater(): AppUpdaterLike | null {
    if (this.mod === undefined) {
      this.mod = app.isPackaged || process.env.PDF_REVIEWER_FORCE_SHELL_UPDATER === "1" ? loadUpdaterModule() : null;
      const u = this.mod?.autoUpdater;
      if (u) {
        u.autoDownload = false;
        u.autoInstallOnAppQuit = true;
        u.allowPrerelease = false;
        u.logger = null;
        // Explicit feed (also written to app-update.yml by electron-builder's `publish` setting).
        u.setFeedURL({ provider: "github", owner: GITHUB_OWNER, repo: GITHUB_REPO, releaseType: "release" });
        u.on("download-progress", (p) =>
          this.onEvent({ kind: "progress", progress: { bytes: p.transferred, total: p.total, files: 0, filesTotal: 1 } }),
        );
        u.on("update-downloaded", (i) => {
          this.downloaded = i.version;
          this.onEvent({ kind: "downloaded", version: i.version });
        });
        u.on("error", () => {
          /* surfaced through the rejected promise of the running call */
        });
      }
    }
    return this.mod?.autoUpdater ?? null;
  }

  async check(): Promise<ShellUpdateCheck> {
    const u = this.updater();
    if (!u) return { status: "unavailable", reason: app.isPackaged ? "electron-updater missing" : "unpackaged build" };
    try {
      const r = await u.checkForUpdates();
      const v = r?.updateInfo?.version;
      if (!v || compareVersions(v, app.getVersion()) <= 0) {
        this.available = null;
        return { status: "uptodate" };
      }
      const size = r.updateInfo.files?.[0]?.size ?? null;
      this.available = { version: v, size };
      let next = this.packages.get(v) ?? null;
      if (!next) {
        next = await fetchShellPackages(v);
        if (next) this.packages.set(v, next);
      }
      return {
        status: "available",
        version: v,
        size,
        autoUpdate: canSelfUpdate(),
        downloaded: this.downloaded === v,
        packages: { current: shellPackageList(), next },
      };
    } catch (err) {
      return { status: "error", detail: String((err as Error)?.message ?? err) };
    }
  }

  async download(): Promise<ActionResult> {
    const u = this.updater();
    if (!u || !this.mod) return { ok: false, code: "unavailable" };
    if (!this.available) return { ok: false, code: "no-update" };
    if (!canSelfUpdate()) return { ok: true }; // nothing to download: the final action opens the download page
    if (this.downloaded === this.available.version) return { ok: true };
    const token = new this.mod.CancellationToken();
    this.token = token;
    try {
      await u.downloadUpdate(token);
      this.downloaded = this.available.version;
      return { ok: true };
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      return /cancel/i.test(msg) ? { ok: false, code: "cancelled" } : { ok: false, code: "error", detail: msg };
    } finally {
      this.token = null;
    }
  }

  cancel(): void {
    this.token?.cancel();
  }

  async apply(): Promise<ActionResult> {
    const u = this.updater();
    const v = this.available?.version;
    if (!canSelfUpdate() || !u) {
      const url = v ? `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/v${v}` : RELEASES_URL;
      await shell.openExternal(url);
      return { ok: true };
    }
    if (!this.downloaded) return { ok: false, code: "no-update" };
    // Windows: silent=false shows the NSIS progress; restart the app afterwards.
    setImmediate(() => u.quitAndInstall(false, true));
    return { ok: true };
  }
}
