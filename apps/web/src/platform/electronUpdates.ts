// Electron implementation of UpdateProvider (§12.4): two rows in the same update modal as the PWA,
// "Web app" (the web layer, downloaded and verified by the shell's main process; final action [Reload]) and
// "App (shell)" (electron-updater; final action [Restart], or [Open download page] where the platform cannot
// update itself). The main process owns all state; this class only mirrors it for this window.
import { signal } from "@preact/signals";
import { actions } from "../app/actions";
import { t } from "../app/i18n";
import { showStatus } from "../app/state";
import { compareVersions, isUpdate, notesBetween, releaseDetail, releaseId, releaseLabel, type ReleaseRef } from "../pwa/manifest";
import { diffPackages, parsePackageList } from "../pwa/packages";
import type { UpdateLayer, UpdateProvider } from "../pwa/provider";
import { RUNNING_PACKAGES } from "../pwa/runningPackages";
import { runningRelease } from "../pwa/pwaProvider";
import { logEvent } from "../debug/log";
import { announceSwitched, prepareSession, reloadSessionPeers } from "../pwa/reloadSync";
import type { PdfReviewerShell } from "./electron";
import type { ActionResult, ShellEvent, WebCheckResult } from "../../../electron/src/shellApi";

type LayerId = UpdateLayer["id"];

function errText(e: unknown): string {
  return String((e as Error)?.message ?? e);
}

function rolledBackMessage(from: string, to: string): string {
  return t("update.rolledBack", "The new version ({from}) did not start correctly. Restored version {to}.", {
    from: from.split("+")[0],
    to: to.split("+")[0],
  });
}

function webCheckError(r: Extract<WebCheckResult, { ok: false }>): string {
  switch (r.code) {
    case "no-keys":
      return t(
        "update.noKeys",
        "Web updates are turned off in this desktop app because it has no key to verify them. It keeps using the web app it was installed with.",
      );
    case "unsigned":
      return t("update.unsigned", "The published web update is not signed, so the desktop app does not install it.");
    case "bad-signature":
      return t("update.badSignature", "The web update has an invalid signature and was not installed.");
    default:
      return t("update.checkFailed", "Could not check for updates: {msg}", { msg: r.detail });
  }
}

export class ElectronUpdateProvider implements UpdateProvider {
  readonly running: ReleaseRef | null = runningRelease();
  readonly layers = signal<UpdateLayer[]>([]);
  lastCheck = 0;
  private nextWebId: string | null = null;

  constructor(private readonly shell: PdfReviewerShell) {
    this.layers.value = [this.blank("web"), this.blank("shell")];
    shell.onEvent((e) => this.onEvent(e));
  }

  private blank(id: LayerId): UpdateLayer {
    return {
      id,
      current: id === "web" ? (this.running?.version ?? "dev") : this.shell.shellVersion,
      currentDetail: id === "web" ? (this.running ? releaseDetail(this.running) : "dev") : this.shell.shellVersion,
      next: null,
      nextDetail: null,
      phase: "idle",
      notes: [],
      packages: null,
      sizes: null,
      progress: null,
      error: null,
      readyElsewhere: false,
      finalAction: id === "web" ? "reload" : "restart",
    };
  }

  private layer(id: LayerId): UpdateLayer {
    return this.layers.peek().find((l) => l.id === id) ?? this.blank(id);
  }

  private patch(id: LayerId, p: Partial<UpdateLayer>): void {
    this.layers.value = this.layers.peek().map((l) => (l.id === id ? { ...l, ...p } : l));
  }

  private busy(id: LayerId): boolean {
    const ph = this.layer(id).phase;
    return ph === "downloading" || ph === "applying";
  }

  private onEvent(e: ShellEvent): void {
    if (e.kind === "web-progress" && this.layer("web").phase === "downloading") this.patch("web", { progress: e.progress });
    else if (e.kind === "shell-progress" && this.layer("shell").phase === "downloading") this.patch("shell", { progress: e.progress });
    else if (e.kind === "shell-downloaded") this.patch("shell", { phase: "ready", progress: null });
    else if (e.kind === "web-rolled-back") showStatus(rolledBackMessage(e.from, e.to), "error");
  }

  async check(opts: { manual?: boolean } = {}): Promise<void> {
    const running = this.running;
    if (!running) return;
    this.lastCheck = Date.now();
    await Promise.all([this.checkWeb(running, !!opts.manual), this.checkShell(!!opts.manual)]);
  }

  private async checkWeb(running: ReleaseRef, manual: boolean): Promise<void> {
    if (this.busy("web")) return;
    const before = this.layer("web").phase;
    if (manual) this.patch("web", { phase: "checking", error: null });
    let r: WebCheckResult;
    try {
      r = await this.shell.web.check();
    } catch (err) {
      r = { ok: false, code: "network", detail: errText(err) };
    }
    if (this.busy("web")) return;
    if (!r.ok) {
      this.nextWebId = null;
      if (manual) this.patch("web", { ...this.blank("web"), phase: "error", error: webCheckError(r) });
      else if (before === "checking") this.patch("web", { phase: "idle" });
      return;
    }
    const latest = r.latest;
    if (latest && isUpdate(latest, running)) {
      const readyElsewhere = r.active.id === latest.id;
      this.nextWebId = latest.id;
      this.patch("web", {
        current: releaseLabel(running, latest),
        next: releaseLabel(latest, running),
        nextDetail: releaseDetail(latest),
        notes: notesBetween(latest.notes, running.version, latest.version),
        packages: diffPackages(RUNNING_PACKAGES, parsePackageList(latest.packages)),
        progress: null,
        readyElsewhere,
        ...(r.needsShell
          ? {
              phase: "idle" as const,
              error: t("update.needsShell", "This web version needs a newer desktop app. Update the app (shell) first."),
            }
          : { phase: readyElsewhere || r.complete ? ("ready" as const) : ("available" as const), error: null }),
      });
      return;
    }
    if (r.active.id !== releaseId(running) && compareVersions(r.active.version, running.version) >= 0) {
      // Another window already switched to a newer layer: only this window's reload is missing.
      this.nextWebId = r.active.id;
      this.patch("web", { next: r.active.version, nextDetail: r.active.version, phase: "ready", readyElsewhere: true, error: null, notes: [], packages: null, progress: null });
      return;
    }
    this.nextWebId = null;
    this.patch("web", { ...this.blank("web"), phase: "uptodate" });
  }

  private async checkShell(manual: boolean): Promise<void> {
    if (this.busy("shell")) return;
    if (manual) this.patch("shell", { phase: "checking", error: null });
    let r: Awaited<ReturnType<PdfReviewerShell["shell"]["check"]>>;
    try {
      r = await this.shell.shell.check();
    } catch (err) {
      r = { status: "error", detail: errText(err) };
    }
    if (this.busy("shell")) return;
    if (r.status === "available") {
      const size = r.size;
      this.patch("shell", {
        next: r.version,
        nextDetail: r.version,
        finalAction: r.autoUpdate ? "restart" : "open-download-page",
        // Without self-update there is nothing to download here: the only action opens the download page.
        phase: !r.autoUpdate || r.downloaded ? "ready" : "available",
        sizes: size != null ? { current: null, after: size, download: size, downloadGz: size, downloadFiles: 1 } : null,
        packages: diffPackages(parsePackageList(r.packages?.current), parsePackageList(r.packages?.next)),
        error: null,
        progress: null,
      });
    } else if (r.status === "error") {
      this.patch("shell", manual ? { ...this.blank("shell"), phase: "error", error: t("update.checkFailed", "Could not check for updates: {msg}", { msg: r.detail }) } : { phase: "idle" });
    } else {
      // "unavailable" (unpackaged build) is not an error worth showing.
      this.patch("shell", { ...this.blank("shell"), phase: "uptodate" });
    }
  }

  async refreshDetails(): Promise<void> {
    const web = this.layer("web");
    if (web.readyElsewhere || (!web.next && web.sizes?.current != null)) return;
    try {
      const sizes = await this.shell.web.sizes();
      // No update: keep only the running layer's size (the latest manifest is the running release).
      if (sizes) this.patch("web", { sizes: this.layer("web").next ? sizes : { current: sizes.current, after: sizes.current ?? 0, download: 0, downloadGz: 0, downloadFiles: 0 } });
    } catch {
      /* sizes stay unknown */
    }
  }

  async download(id: LayerId): Promise<void> {
    if (this.busy(id) || !this.layer(id).next) return;
    const web = id === "web";
    this.patch(id, { phase: "downloading", error: null, progress: { bytes: 0, total: this.layer(id).sizes?.download ?? 0, files: 0, filesTotal: 0 } });
    let r: ActionResult;
    try {
      r = web ? await this.shell.web.download() : await this.shell.shell.download();
    } catch (err) {
      r = { ok: false, code: "error", detail: errText(err) };
    }
    if (r.ok) this.patch(id, { phase: "ready", progress: null });
    else if (r.code === "cancelled") this.patch(id, { phase: "available", progress: null });
    else
      this.patch(id, {
        phase: "error",
        progress: null,
        error:
          r.code === "needs-shell"
            ? t("update.needsShell", "This web version needs a newer desktop app. Update the app (shell) first.")
            : t("update.downloadFailed", "Download failed ({path}: {msg}). The current version keeps working; try again later.", {
                path: "-",
                msg: r.detail ?? r.code ?? "?",
              }),
      });
    if (web) await this.refreshDetails();
  }

  cancel(id: LayerId): void {
    if (id === "web") this.shell.web.cancel();
    else this.shell.shell.cancel();
  }

  async apply(id: LayerId): Promise<void> {
    const l = this.layer(id);
    if (l.phase !== "ready") return;
    this.patch(id, { phase: "applying" });
    try {
      if (id === "shell") {
        if (l.finalAction === "open-download-page") {
          await this.shell.shell.apply();
          this.patch(id, { phase: "ready" });
          return;
        }
        await prepareSession(); // flush notes in this session's windows before the app quits
        const r = await this.shell.shell.apply();
        if (!r.ok) throw new Error(r.detail ?? r.code ?? "restart failed");
        return;
      }
      if (!l.readyElsewhere) {
        // 1. Switch the shell's active pointer (downgrade / minShell are re-checked there).
        const r = await this.shell.web.apply();
        if (!r.ok) throw new Error(r.detail ?? r.code ?? "apply failed");
        if (this.nextWebId) announceSwitched(this.nextWebId);
      }
      // 2. Same-session windows flush notes and stash the PDF (§7.1), 3. reload them (§12.3 step 5).
      await prepareSession();
      logEvent("info", "app", "update applied, reloading");
      reloadSessionPeers();
      location.reload();
    } catch (err) {
      this.patch(id, { phase: "error", error: t("update.applyFailed", "Could not switch to the new version: {msg}", { msg: errText(err) }) });
    }
  }

  /** Another window switched the web layer to `id` (BroadcastChannel "pdf-reviewer:update"). */
  noteSwitched(id: string): void {
    if (!this.running || releaseId(this.running) === id) return;
    void this.checkWeb(this.running, false);
  }
}

/**
 * Electron side of the start-up: tell the shell this page booted (cancels the fallback watchdog of a freshly
 * downloaded web layer, §12.4), show a fallback notice, then open PDFs the OS launched this window with.
 */
export async function electronBooted(shell: PdfReviewerShell, running: ReleaseRef | null): Promise<void> {
  if (running) {
    const reply = await shell.booted(releaseId(running)).catch(() => null);
    if (reply?.rolledBack) showStatus(rolledBackMessage(reply.rolledBack.from, reply.rolledBack.to), "error");
  }
  const files = await shell.takeLaunchFiles().catch(() => []);
  if (files.length) {
    await actions.openFiles(files.map((f) => new File([new Uint8Array(f.data)], f.name, { type: /\.pdf$/i.test(f.name) ? "application/pdf" : "" })));
  }
}
