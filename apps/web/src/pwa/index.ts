// Service worker registration, offline-readiness status (C1) and the update system (C2, §12.3).
import { offlineStatus } from "./status";
import { initUpdates } from "./updates";
import { stripReleaseHint } from "./releaseHint";
import { platform } from "../platform/electron";

export { offlineStatus } from "./status";
export type { OfflineState, OfflineStatus } from "./status";
export { checkForUpdates, openUpdateModal, updateProvider } from "./updates";
export type { UpdateLayer, UpdatePhase, UpdateProvider } from "./provider";

const MSG_PROGRESS = "pdf-reviewer:precache-progress";

function canRegister(): boolean {
  if (!import.meta.env.PROD) return false; // never in the Vite dev server
  if (platform.isElectron) return false; // the shell's app:// protocol handler serves the web layer (§12.4)
  if (!("serviceWorker" in navigator)) return false;
  const { protocol, hostname } = location;
  return protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function trackInstalling(worker: ServiceWorker): void {
  const onState = () => {
    if (worker.state === "installed" || worker.state === "activating" || worker.state === "activated") {
      offlineStatus.value = { state: "ready", percent: 100 };
    } else if (worker.state === "redundant") {
      // Install failed (e.g. offline during the first download); retried on the next load, keeping what was cached.
      if (offlineStatus.value.state === "preparing") offlineStatus.value = { state: "error", percent: 0 };
    }
  };
  worker.addEventListener("statechange", onState);
  onState();
}

async function register(base: string): Promise<ServiceWorkerRegistration | null> {
  try {
    const reg = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
    if (reg.active) {
      // An active worker means a release was fully downloaded earlier (or a C1 install is migrating).
      offlineStatus.value = { state: "ready", percent: 100 };
    } else if (reg.installing) {
      offlineStatus.value = { state: "preparing", percent: 0 };
      trackInstalling(reg.installing);
    } else if (reg.waiting) {
      offlineStatus.value = { state: "ready", percent: 100 };
    }
    reg.addEventListener("updatefound", () => {
      // First-time install only; a changed sw.js of an update installs quickly and waits (no download).
      if (!reg.active && reg.installing) {
        offlineStatus.value = { state: "preparing", percent: 0 };
        trackInstalling(reg.installing);
      }
    });
    return reg;
  } catch {
    offlineStatus.value = { state: "error", percent: 0 };
    return null;
  }
}

/** Registers <base>sw.js with scope <base> (no-op in dev and on insecure origins) and starts the update system. */
export function initPwa(): void {
  // The opener's release hint (?pr-rel=) only matters for this navigation; a later reload follows the pointer.
  stripReleaseHint();
  const base = import.meta.env.BASE_URL;
  let registered: Promise<unknown> = Promise.resolve(null);
  if (canRegister()) {
    navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { type?: string; done?: number; total?: number } | null;
      if (d?.type !== MSG_PROGRESS || !d.total) return;
      if (offlineStatus.value.state === "ready") return;
      offlineStatus.value = { state: "preparing", percent: Math.min(99, Math.floor((100 * (d.done ?? 0)) / d.total)) };
    });
    registered =
      document.readyState === "complete"
        ? register(base)
        : new Promise((resolve) => addEventListener("load", () => resolve(register(base)), { once: true }));
  }
  initUpdates(registered);
}

export { OfflineBadge } from "./OfflineBadge";
export { UpdateModalHost, updateAttention } from "./UpdateButton";
