// Update system wiring for this window: the provider singleton, the modal-open state, automatic checks
// (startup, window focus at most every 6 h), Alt+U (§6) and the start-up/boot reporting (§12.3).
import { signal } from "@preact/signals";
import { listenToWorker, purgeStaleStashes, reportBooted, restoreStashedDocument, sayHello } from "./boot";
import { summarize } from "./provider";
import { PwaUpdateProvider } from "./pwaProvider";
import { initReloadSync } from "./reloadSync";
import type { ReleaseRef } from "./manifest";
import type { UpdateProvider } from "./provider";
import { electronShell } from "../platform/electron";
import { ElectronUpdateProvider, electronBooted } from "../platform/electronUpdates";

const FOCUS_INTERVAL_MS = 6 * 3600 * 1000;

/** PWA: service worker + Cache Storage. Electron (§12.4): web layer + shell rows, served by the main process. */
export const updateProvider: UpdateProvider & { readonly running: ReleaseRef | null; lastCheck: number; noteSwitched(id: string): void } =
  electronShell ? new ElectronUpdateProvider(electronShell) : new PwaUpdateProvider();

/** The update modal is open in this window. */
export const updateModalOpen = signal(false);

export function openUpdateModal(): void {
  updateModalOpen.value = true;
  void updateProvider.refreshDetails();
}

/** Menu item "Check for updates": opens the modal and checks now (errors are shown there). */
export function checkForUpdates(): Promise<void> {
  updateModalOpen.value = true;
  return updateProvider.check({ manual: true }).then(() => updateProvider.refreshDetails());
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  // Alt combinations are judged by event.code (macOS Option types special characters, §6).
  if (e.code !== "KeyU") return;
  const phase = summarize(updateProvider.layers.peek()).phase;
  if (phase !== "available" && phase !== "downloading" && phase !== "ready" && phase !== "error") return;
  e.preventDefault();
  openUpdateModal();
}

let started = false;
/** Called once by initPwa(); `registered` resolves after the service worker registration attempt. */
export function initUpdates(registered: Promise<unknown>): void {
  if (started) return;
  started = true;
  const running = updateProvider.running;
  // The stash restore also runs without a service worker (the fallback update is a plain reload).
  const restored = restoreStashedDocument().catch(() => false);
  void purgeStaleStashes();
  if (!running) return; // dev server: no release identity, no update checks
  initReloadSync({ onSwitched: (id) => updateProvider.noteSwitched(id) });
  if (!electronShell) listenToWorker(running);
  addEventListener("keydown", onKeyDown);
  addEventListener("focus", () => {
    if (Date.now() - updateProvider.lastCheck >= FOCUS_INTERVAL_MS) void updateProvider.check();
  });
  void (async () => {
    // "booted" means the app started (§12.3 step 6). It must not wait for the stashed PDF to be restored: a
    // large PDF can take longer than the 15 s boot window, and the worker would then roll a good release back.
    await registered.catch(() => {});
    if (electronShell) {
      // The shell's fallback watchdog waits for this (§12.4); no service worker exists in Electron.
      await electronBooted(electronShell, running).catch(() => {});
    } else {
      await reportBooted(running).catch(() => {});
      navigator.serviceWorker?.addEventListener("controllerchange", () => void sayHello(running));
    }
    await restored;
    await updateProvider.check();
  })();
}
