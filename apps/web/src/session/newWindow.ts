// Opening another PDF while one is open: it gets its own window and session (§5, §12.1 navigate-new).
// A File cannot travel in a URL, so the new window is opened synchronously (inside the user gesture when
// there is one) with ?open=<nonce>; it asks its opener for the file (want-doc) and receives it with
// window.postMessage (give-doc). Protocol overview: ./protocol.ts.
import { actions } from "../app/actions";
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";
import { NS, isEnvelope, type Envelope, type Msg } from "./protocol";
import { windowRole } from "./role";
import { withReleaseHint } from "../pwa/releaseHint";

const PENDING_TTL_MS = 120_000;
const pendingFiles = new Map<string, File | Promise<File | null>>();
const pageId = crypto.randomUUID();

function envelope(msg: Msg): Envelope {
  return { ...msg, ns: NS, from: pageId } as Envelope;
}

function tryOpen(nonce: string): Window | null {
  try {
    return window.open(withReleaseHint(`${import.meta.env.BASE_URL}?open=${nonce}`), "_blank");
  } catch {
    return null;
  }
}

/**
 * Open `file` in a new window. Call synchronously from the event handler (popup blockers, §5). `file` may be a
 * promise (File ▸ Open recent reads the stored copy while the window opens); pass `name` then.
 */
export function openInNewWindow(file: File | Promise<File | null>, name = file instanceof File ? file.name : ""): void {
  const nonce = crypto.randomUUID();
  pendingFiles.set(nonce, file);
  setTimeout(() => pendingFiles.delete(nonce), PENDING_TTL_MS);
  if (tryOpen(nonce)) return;
  // Blocked (no user gesture, e.g. a drop or an OS launch): ask; the button click is a fresh gesture.
  void choiceDialog({
    title: t("newWindow.title", "Open in a new window"),
    message: t("newWindow.message", "{name} will open in a new window, next to the PDF that is already open.", {
      name,
    }),
    buttons: [
      { id: "open", label: t("newWindow.open", "Open"), primary: true },
      { id: "cancel", label: t("common.cancel", "Cancel") },
    ],
  }).then((choice) => {
    if (choice !== "open") {
      pendingFiles.delete(nonce);
      return;
    }
    if (!tryOpen(nonce)) {
      pendingFiles.delete(nonce);
      showStatus(t("detach.blocked", "The browser blocked the new window. Allow pop-ups for this site and try again."), "error");
    }
  });
}

let started = false;
/** Serve want-doc requests (any window can be an opener) and, in an incoming window, fetch our file. */
export function initNewWindowHandshake(): void {
  if (started) return;
  started = true;
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin || !isEnvelope(e.data)) return;
    const m = e.data;
    if (m.type === "want-doc") {
      const pending = pendingFiles.get(m.nonce);
      const source = e.source as Window | null;
      if (!pending || !source) return;
      pendingFiles.delete(m.nonce);
      void Promise.resolve(pending).then((file) => {
        if (file) source.postMessage(envelope({ type: "give-doc", nonce: m.nonce, file }), location.origin);
      });
    } else if (m.type === "give-doc" && windowRole.kind === "incoming" && m.nonce === windowRole.nonce) {
      // Drop ?open= so that a reload starts clean; from here on this is an ordinary main window.
      history.replaceState(null, "", import.meta.env.BASE_URL);
      void actions.openFile(m.file);
    }
  });
  if (windowRole.kind === "incoming") {
    const opener = window.opener as Window | null;
    if (opener && !opener.closed) {
      opener.postMessage(envelope({ type: "want-doc", nonce: windowRole.nonce }), location.origin);
    } else {
      history.replaceState(null, "", import.meta.env.BASE_URL);
    }
  }
}
