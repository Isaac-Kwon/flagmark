// Cross-window coordination for "reload into the new version" over BroadcastChannel "pdf-reviewer:update"
// (§12.2, §12.3 step 5). Only windows of the same review session (main + its detached pane window, §5) are
// reloaded; windows of other sessions just learn that a new version is ready.
//
// Messages: {type:"prepare", session, nonce} -> each window of that session answers "prepare-ack", flushes
// its notes and (main window only) stashes its PDF (§7.1), then answers "prepared". {type:"reload", session}
// reloads that session's windows. {type:"switched", id} tells every other window the pointer moved.
// After the reload the detached-pane protocol (src/session) reconnects the windows: the main window
// restores its document from the stash with the same sessionId, so the detached window's hello matches.
import { currentPage, doc } from "../app/state";
import { flush } from "../notes/persistence";
import { windowRole } from "../session/role";
import { stashPdf } from "./stash";

export const UPDATE_CHANNEL = "pdf-reviewer:update";

type SyncMsg =
  | { type: "prepare"; session: string; nonce: string }
  | { type: "prepare-ack"; nonce: string; wid: string }
  | { type: "prepared"; nonce: string; wid: string }
  | { type: "reload"; session: string }
  | { type: "switched"; id: string };

const wid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
let bc: BroadcastChannel | null = null;
let onSwitched: (id: string) => void = () => {};

/** Session id of this window: the open document's, or the one a detached window was opened for. */
export function mySession(): string | null {
  return doc.peek()?.sessionId ?? (windowRole.kind === "detached" ? windowRole.sessionId : null);
}

/** Flush notes and, in a main window, stash the open PDF so the reloaded page can restore it. */
export async function prepareThisWindow(): Promise<void> {
  await flush().catch(() => {});
  const d = doc.peek();
  if (!d || windowRole.kind === "detached") return; // detached windows mirror main and never persist (§5)
  await stashPdf({ sessionId: d.sessionId, fileName: d.fileName, sha256: d.sha256, page: currentPage.peek().page }, d.blob);
}

function post(m: SyncMsg): void {
  try {
    bc?.postMessage(m);
  } catch {
    /* channel closed */
  }
}

/** Prepare every window of this session (this one included). Resolves when all answered or after a timeout. */
export async function prepareSession(): Promise<void> {
  const session = mySession();
  const own = prepareThisWindow();
  if (!session || !bc) return own;
  const nonce = crypto.randomUUID();
  const acked = new Set<string>();
  const prepared = new Set<string>();
  const ch = new BroadcastChannel(UPDATE_CHANNEL);
  try {
    const allDone = new Promise<void>((resolve) => {
      let ackWindowOver = false;
      const check = () => {
        if (ackWindowOver && [...acked].every((w) => prepared.has(w))) resolve();
      };
      ch.onmessage = (e: MessageEvent<SyncMsg>) => {
        const m = e.data;
        if (m?.type === "prepare-ack" && m.nonce === nonce) acked.add(m.wid);
        if (m?.type === "prepared" && m.nonce === nonce) {
          prepared.add(m.wid);
          check();
        }
      };
      // Give peers a moment to announce themselves, then wait for every announced peer.
      setTimeout(() => {
        ackWindowOver = true;
        check();
      }, 400);
      setTimeout(resolve, 8000);
    });
    ch.postMessage({ type: "prepare", session, nonce } satisfies SyncMsg);
    await Promise.all([own, allDone]);
  } finally {
    ch.close();
  }
}

/** Reload the other windows of this session (the caller reloads itself afterwards). */
export function reloadSessionPeers(): void {
  const session = mySession();
  if (session) post({ type: "reload", session });
}

/** Tell all other windows that the active pointer moved to `id`. */
export function announceSwitched(id: string): void {
  post({ type: "switched", id });
}

export function initReloadSync(handlers: { onSwitched: (id: string) => void }): void {
  onSwitched = handlers.onSwitched;
  if (bc || typeof BroadcastChannel === "undefined") return;
  bc = new BroadcastChannel(UPDATE_CHANNEL);
  bc.onmessage = (e: MessageEvent<SyncMsg>) => {
    const m = e.data;
    if (!m || typeof m !== "object") return;
    switch (m.type) {
      case "prepare":
        if (m.session !== mySession()) return;
        post({ type: "prepare-ack", nonce: m.nonce, wid });
        void prepareThisWindow()
          .catch((err) => console.error("pdf-reviewer: prepare for update failed", err))
          .finally(() => post({ type: "prepared", nonce: m.nonce, wid }));
        break;
      case "reload":
        if (m.session === mySession()) location.reload();
        break;
      case "switched":
        onSwitched(m.id);
        break;
    }
  };
}
