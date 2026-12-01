// Update system wiring for this window: the provider singleton, the modal-open state, automatic checks
// (startup, window focus at most every 6 h), Alt+U (§6) and the start-up/boot reporting (§12.3).
import { signal } from "@preact/signals";
import { listenToWorker, purgeStaleStashes, reportBooted, restoreStashedDocument, sayHello } from "./boot";
import { summarize } from "./provider";
import { PwaUpdateProvider } from "./pwaProvider";
import { initReloadSync } from "./reloadSync";

const FOCUS_INTERVAL_MS = 6 * 3600 * 1000;

export const updateProvider = new PwaUpdateProvider();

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
  listenToWorker(running);
  addEventListener("keydown", onKeyDown);
  addEventListener("focus", () => {
    if (Date.now() - updateProvider.lastCheck >= FOCUS_INTERVAL_MS) void updateProvider.check();
  });
  void (async () => {
    await Promise.all([registered.catch(() => {}), restored]);
    await reportBooted(running).catch(() => {});
    navigator.serviceWorker?.addEventListener("controllerchange", () => void sayHello(running));
    await updateProvider.check();
  })();
}
