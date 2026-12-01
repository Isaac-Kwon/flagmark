// Service worker registration and offline-readiness status (C1).
import { offlineStatus } from "./status";

export { offlineStatus } from "./status";
export type { OfflineState, OfflineStatus } from "./status";

const MSG_PROGRESS = "pdf-reviewer:precache-progress";

function canRegister(): boolean {
  if (!import.meta.env.PROD) return false; // never in the Vite dev server
  if (!("serviceWorker" in navigator)) return false;
  const { protocol, hostname } = location;
  return protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function trackInstalling(worker: ServiceWorker): void {
  const onState = () => {
    if (worker.state === "installed" || worker.state === "activating" || worker.state === "activated") {
      offlineStatus.value = { state: "ready", percent: 100 };
    } else if (worker.state === "redundant") {
      // Install failed (e.g. offline during precache); retried on the next load.
      if (offlineStatus.value.state === "preparing") offlineStatus.value = { state: "error", percent: 0 };
    }
  };
  worker.addEventListener("statechange", onState);
  onState();
}

/** Registers /<base>/sw.js with scope /<base>/. No-op in dev and on insecure origins. */
export function initPwa(): void {
  if (!canRegister()) return;
  const base = import.meta.env.BASE_URL;

  navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: string; done?: number; total?: number } | null;
    if (d?.type !== MSG_PROGRESS || !d.total) return;
    // A refresh of an already-ready app (new version installing) must not flip the status back.
    if (offlineStatus.value.state === "ready") return;
    offlineStatus.value = { state: "preparing", percent: Math.min(99, Math.floor((100 * (d.done ?? 0)) / d.total)) };
  });

  const register = async () => {
    try {
      const reg = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
      if (reg.active && reg.active.state === "activated") {
        // An installed worker means the full precache completed earlier.
        offlineStatus.value = { state: "ready", percent: 100 };
      } else if (reg.installing) {
        offlineStatus.value = { state: "preparing", percent: 0 };
        trackInstalling(reg.installing);
      } else if (reg.waiting || reg.active) {
        offlineStatus.value = { state: "ready", percent: 100 };
      }
      reg.addEventListener("updatefound", () => {
        // First-time install only; later updates keep showing "ready" (update UI is C2).
        if (!reg.active && reg.installing) {
          offlineStatus.value = { state: "preparing", percent: 0 };
          trackInstalling(reg.installing);
        }
      });
    } catch {
      offlineStatus.value = { state: "error", percent: 0 };
    }
  };
  if (document.readyState === "complete") void register();
  else addEventListener("load", () => void register(), { once: true });
}

export { OfflineBadge } from "./OfflineBadge";
