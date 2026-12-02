// Update system wiring for this window: the provider singleton, the modal-open state, automatic checks
// (startup, every hour while the window is visible, window focus at most every 6 h), Alt+U (§6) and the
// start-up/boot reporting (§12.3).
import { effect, signal } from "@preact/signals";
import { levelEnabled, logEvent, redact } from "../debug/log";
import { listenToWorker, purgeStaleStashes, reportBooted, restoreStashedDocument, sayHello } from "./boot";
import { summarize } from "./provider";
import { PwaUpdateProvider } from "./pwaProvider";
import { initReloadSync } from "./reloadSync";
import type { ReleaseRef } from "./manifest";
import type { UpdateProvider } from "./provider";
import { electronShell } from "../platform/electron";
import { ElectronUpdateProvider, electronBooted } from "../platform/electronUpdates";

const FOCUS_INTERVAL_MS = 6 * 3600 * 1000;
/** Background re-check period. A hidden window does not poll; it catches up when it becomes visible again. */
export const POLL_INTERVAL_MS = 3600 * 1000;
/** How often the poll timer looks at the clock (a sleeping laptop skips timer ticks). */
const POLL_TICK_MS = 5 * 60 * 1000;

function pollDue(): boolean {
  return document.visibilityState === "visible" && Date.now() - updateProvider.lastCheck >= POLL_INTERVAL_MS;
}

/** PWA: service worker + Cache Storage. Electron (§12.4): web layer + shell rows, served by the main process. */
export const updateProvider: UpdateProvider & { readonly running: ReleaseRef | null; lastCheck: number; noteSwitched(id: string): void } =
  electronShell ? new ElectronUpdateProvider(electronShell) : new PwaUpdateProvider();

// Log each layer's phase change (checking / uptodate / available / ready / error ...), never the release notes.
const lastPhase = new Map<string, string>();
effect(() => {
  const layers = updateProvider.layers.value;
  if (!levelEnabled("info")) return;
  for (const l of layers) {
    const key = `${l.phase}|${l.next ?? ""}|${l.error ?? ""}`;
    if (lastPhase.get(l.id) === key) continue;
    lastPhase.set(l.id, key);
    if (l.phase === "idle") continue;
    const detail = l.phase === "error" ? `: ${redact(String(l.error ?? "")).slice(0, 200)}` : l.next ? ` (${l.current} -> ${l.next})` : "";
    logEvent(l.phase === "error" ? "warn" : "info", "app", `update ${l.id} ${l.phase}${detail}`);
  }
});

/** The update modal is open in this window. */
export const updateModalOpen = signal(false);

export function openUpdateModal(): void {
  updateModalOpen.value = true;
  void updateProvider.refreshDetails();
}

/** Help ▸ Check for updates…: opens the update modal and checks now (the result and errors are shown there). */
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
  // Periodic check: a newer release then shows the "Update" button at the right end of the menubar.
  setInterval(() => {
    if (pollDue()) void updateProvider.check();
  }, POLL_TICK_MS);
  document.addEventListener("visibilitychange", () => {
    if (pollDue()) void updateProvider.check();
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
