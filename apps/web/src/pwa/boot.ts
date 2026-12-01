// Start-up side of the update system: restore a document stashed before an update reload (§7.1), report this
// window's release to the service worker ("hello", used for lazy chunks and cleanup) and signal "booted" so the
// worker does not roll the switch back (§12.3 step 6).
import { currentPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { installDocument } from "../notes/lifecycle";
import { windowRole } from "../session/role";
import { deleteMeta, getMeta, markBooted, type RolledBack } from "./appdb";
import { releaseId, type ReleaseRef } from "./manifest";
import { askWorker, swRegistration } from "./pwaProvider";
import { deleteStash, loadStash, pendingStash, purgeStaleStashes } from "./stash";

const MSG = "pdf-reviewer:";

/** Reopen the PDF this tab stashed right before an update reload, then delete the stash. */
export async function restoreStashedDocument(): Promise<boolean> {
  const info = pendingStash();
  if (!info) return false;
  if (windowRole.kind === "detached") {
    await deleteStash(info);
    return false;
  }
  try {
    const blob = await loadStash(info);
    if (!blob) return false;
    // Same sessionId: a detached pane window of this session reconnects to it after its own reload (§5).
    await installDocument({ blob, fileName: info.fileName, sha256: info.sha256, sessionId: info.sessionId }, () => {
      if (info.page >= 1) currentPage.value = { page: info.page, source: "notes" };
    });
    return true;
  } catch (err) {
    console.error("pdf-reviewer: could not restore the document after the update", err);
    return false;
  } finally {
    await deleteStash(info);
  }
}

function rolledBackMessage(r: RolledBack): string {
  return t("update.rolledBack", "The new version ({from}) did not start correctly. Restored version {to}.", {
    from: r.from.split("+")[0],
    to: r.to.split("+")[0],
  });
}

/** Mark this release booted, say hello to the worker and show a pending rollback notice. */
export async function reportBooted(running: ReleaseRef): Promise<void> {
  const id = releaseId(running);
  const reg = await swRegistration();
  if (!reg) return;
  try {
    await markBooted(id);
  } catch {
    return; // IndexedDB unavailable: no update bookkeeping in this browser
  }
  const rolled = await getMeta<RolledBack>("rolledBack").catch(() => undefined);
  if (rolled && rolled.to === id) {
    await deleteMeta("rolledBack").catch(() => {});
    showStatus(rolledBackMessage(rolled), "error");
  }
  const worker = reg.active ?? reg.waiting ?? reg.installing;
  await askWorker(worker, { type: `${MSG}booted`, id }, 5000);
}

/** Messages from the worker: version queries (cleanup) and rollback notices. */
export function listenToWorker(running: ReleaseRef): void {
  if (!("serviceWorker" in navigator)) return;
  const id = releaseId(running);
  navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: string; from?: string; to?: string } | null;
    if (d?.type === `${MSG}version-query`) {
      (e.source as ServiceWorker | null)?.postMessage({ type: `${MSG}hello`, id });
    } else if (d?.type === `${MSG}rolled-back` && d.to === id && d.from && d.to) {
      void deleteMeta("rolledBack").catch(() => {});
      showStatus(rolledBackMessage({ from: d.from, to: d.to, at: Date.now() }), "error");
    }
  });
  // Messages from a worker to an uncontrolled page are queued until the client starts them.
  navigator.serviceWorker.startMessages?.();
}

export async function sayHello(running: ReleaseRef): Promise<void> {
  const reg = await swRegistration();
  await askWorker(reg?.active, { type: `${MSG}hello`, id: releaseId(running) });
}

export { purgeStaleStashes };
