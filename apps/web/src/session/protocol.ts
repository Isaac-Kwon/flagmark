// Multi-window protocol for pane detachment (§5, §11 C1-5, §12.1). DOM-free so it can be unit tested.
//
// ROLES (decided once from the URL at load, see parseRole):
//   main      /pdf-reviewer/                       owns the document state and persistence (IndexedDB,
//                                                  Web Lock). Exactly one per session.
//   detached  /pdf-reviewer/?pane=notes|pdf&session=<sessionId>
//                                                  shows one pane; keeps a MIRROR of the state, edits it
//                                                  locally (so typing/IME never wait for a round trip) and
//                                                  forwards every change to main. Never persists.
//   viewer    /pdf-reviewer/?view=full&session=<sessionId>
//                                                  the full view (§8) in its own window: a READ-ONLY mirror of
//                                                  notes / history / current page. Never edits or persists;
//                                                  its only requests are view-goto (and recall).
//   incoming  /pdf-reviewer/?open=<nonce>          a new document window (another PDF, §5 "PDF 여러 개");
//                                                  becomes a main window with its own session after it
//                                                  received the File from its opener.
//
// TRANSPORTS
//   BroadcastChannel "pdf-reviewer:review-<sessionId>" (§12.2) for everything except document hand-over.
//   window.postMessage (opener <-> popup, same origin only) for messages carrying the PDF Blob and to learn
//   the peer's WindowProxy (needed for focus() and close()); falls back to the channel without an opener.
//   Every message is wrapped as { ns: "pdf-reviewer", from: <per-page-load id>, ...msg }.
//
// MESSAGES (C = channel, W = window.postMessage)
//   main -> all     C heartbeat {pane, release, hasDoc}
//                                                 every 2 s; `pane` = which pane main thinks is detached;
//                                                 `release` = main's release id. A secondary window on another
//                                                 release reloads into main's once main has the document (§12.3)
//   main -> all     C closing                     on pagehide (close OR reload)
//   detached->main  W hello {sessionId, pane, seq, snapshot?, blob?}
//                                                 on boot, and whenever a heartbeat comes from a main page
//                                                 load it has not greeted yet (= main was reloaded). A
//                                                 detached window that has the document includes its mirror
//                                                 + the Blob so a reloaded main gets its document back.
//   main->detached  W init {snapshot, blob}       reply to a hello without snapshot (fresh popup). The Blob is
//                                                 structured-cloned; sha256 travels in the snapshot so the
//                                                 detached PDF pane never re-hashes.
//   both            C notes-changed {changes}     [page, text | null][] per-page diff of the notes Map
//   both            C goto {page, source, seq|ack} current page (§5 single state with source tag)
//   both            C state {history?, dirty?, readOnly?, viewing?, focused?, numPages?}
//                                                 small shared signals; each window only sends/accepts the
//                                                 fields it owns (see FIELD_OWNER)
//   both            C quote {quotes}              quotes go to the window that owns the Notes textarea, so
//                                                 the insertion is a native, undoable edit there (§4.5)
//   detached->main  C attach                      "Attach" pressed; the popup closes itself right after
//   detached->main  C bye                         popup pagehide (close or reload; main checks win.closed)
//   main->detached  C attach-request              main's "bring back" button; the popup closes itself
//   both            C recall {recall}             recall request (§8.1, recall/bus.ts): kind "highlight" is handled
//                                                 by the window showing the PDF pane, kind "reveal" by the window
//                                                 showing the Notes pane; the other window ignores it
//   detached->main  W launch-files {files}        launchQueue/drop files received by a detached window (§12.1)
//   incoming->opener W want-doc {nonce} / opener->incoming W give-doc {nonce, file}
//   viewer->main    W/C view-hello {sessionId}     viewer boot (and after a main reload); main answers view-init
//   main->viewer    W/C view-init {snapshot}       mirror for the viewer (no Blob: the full view needs no PDF)
//   viewer->main    C view-goto {page}            "Go to page" in the full-view window; main applies it like a
//                                                 Notes page switch and re-broadcasts goto to everyone
//   viewer->main    C view-bye                    viewer pagehide (close or reload)
//   While a viewer is linked, main also mirrors notes-changed / goto / state on the channel (as it does for a
//   detached pane); the viewer applies every goto / notes-changed / state it hears, whoever sent it.
//
// AUTHORITY AND ORDERING
//   * notes text: whichever window shows the Notes editor is the only one that edits it (quotes are routed
//     there), so per-page last-writer-wins without echo is safe and the editor is never reset under the user.
//   * current page: main is authoritative. A detached window numbers its goto intents (seq); main applies them
//     and re-broadcasts its state with ack = last seq seen. The detached window ignores main's gotos whose ack
//     is older than its own last intent, so a fast PageDown burst never bounces back.
//   * close vs reload of main: after `closing`, the detached window closes itself unless a heartbeat arrives
//     within 5 s (it also closes as soon as window.opener.closed is true). A heartbeat from a new main page
//     load triggers hello -> the reloaded main re-adopts the document (sessionStorage keeps sessionId+pane).
import type { HistoryEntry } from "@pdf-reviewer/core";
import type { QuoteRequest } from "../app/actions";
import type { PageSource } from "../app/state";
import type { RecallMsg } from "../recall/bus";

export type PaneName = "notes" | "pdf";

export const NS = "pdf-reviewer";
export const HEARTBEAT_MS = 2000;
export const CLOSE_GRACE_MS = 5000;
/** sessionStorage key (per tab, survives reload) for the main window's session + detached pane. */
export const SESSION_KEY = "pdf-reviewer:session";

export function channelName(sessionId: string): string {
  return `pdf-reviewer:review-${sessionId}`;
}

export type WindowRole =
  | { kind: "main" }
  | { kind: "detached"; pane: PaneName; sessionId: string }
  | { kind: "viewer"; sessionId: string }
  /** The AI panel window (ai/bridge.ts): not part of a review session, mirrors the AI jobs of every window. */
  | { kind: "ai" }
  | { kind: "incoming"; nonce: string };

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export function parseRole(search: string): WindowRole {
  const q = new URLSearchParams(search);
  const pane = q.get("pane");
  const session = q.get("session");
  if ((pane === "notes" || pane === "pdf") && session && ID_RE.test(session)) {
    return { kind: "detached", pane, sessionId: session };
  }
  if (q.get("view") === "full" && session && ID_RE.test(session)) return { kind: "viewer", sessionId: session };
  if (q.get("view") === "ai") return { kind: "ai" };
  const nonce = q.get("open");
  if (nonce && ID_RE.test(nonce)) return { kind: "incoming", nonce };
  return { kind: "main" };
}

export function detachedUrl(base: string, pane: PaneName, sessionId: string): string {
  return `${base}?pane=${pane}&session=${encodeURIComponent(sessionId)}`;
}

/** URL of the full-view window of a session. */
export function viewerUrl(base: string, sessionId: string): string {
  return `${base}?view=full&session=${encodeURIComponent(sessionId)}`;
}

/** URL of the AI panel window (ai/bridge.ts). */
export function aiPanelUrl(base: string): string {
  return `${base}?view=ai`;
}

/** Everything a detached window needs to mirror the main window (and vice versa after a main reload). */
export interface Snapshot {
  sessionId: string;
  fileName: string;
  sha256: string;
  numPages: number;
  notes: Array<[number, string]>;
  history: HistoryEntry[];
  dirty: boolean;
  page: { page: number; source: PageSource };
  readOnly: boolean;
  viewing: number | null;
  focused: boolean;
}

export interface StatePatch {
  history?: HistoryEntry[];
  dirty?: boolean;
  readOnly?: boolean;
  viewing?: number | null;
  focused?: boolean;
  numPages?: number;
}

export type FieldName = keyof StatePatch;

/**
 * Which window owns a shared field: "notes" = the window showing the Notes pane, "pdf" = the window
 * showing the PDF pane, "main" = always the main window, "any" = last writer wins.
 */
export const FIELD_OWNER: Record<FieldName, "notes" | "pdf" | "main" | "any"> = {
  history: "any",
  dirty: "any",
  readOnly: "main",
  viewing: "pdf",
  focused: "notes",
  numPages: "pdf",
};

export type NoteChange = [page: number, text: string | null];

export type Msg =
  | { type: "heartbeat"; pane: PaneName | null; release?: string | null; hasDoc?: boolean }
  | { type: "closing" }
  | { type: "hello"; sessionId: string; pane: PaneName; seq: number; snapshot: Snapshot | null; blob: Blob | null }
  | { type: "init"; snapshot: Snapshot; blob: Blob; ack: number }
  | { type: "notes-changed"; changes: NoteChange[] }
  | { type: "goto"; page: number; source: PageSource; seq?: number; ack?: number }
  | { type: "state"; patch: StatePatch }
  | { type: "quote"; quotes: QuoteRequest[] }
  | { type: "recall"; recall: RecallMsg }
  | { type: "attach" }
  | { type: "bye" }
  | { type: "attach-request" }
  | { type: "launch-files"; files: File[] }
  | { type: "view-hello"; sessionId: string }
  | { type: "view-init"; snapshot: Snapshot }
  | { type: "view-goto"; page: number }
  | { type: "view-bye" }
  | { type: "want-doc"; nonce: string }
  | { type: "give-doc"; nonce: string; file: File };

export type Envelope = Msg & { ns: typeof NS; from: string };

export function isEnvelope(data: unknown): data is Envelope {
  const d = data as Partial<Envelope> | null;
  return !!d && typeof d === "object" && d.ns === NS && typeof d.type === "string" && typeof d.from === "string";
}

/** Per-page differences between two notes Maps (null = page removed). */
export function diffNotes(prev: Map<number, string>, next: Map<number, string>): NoteChange[] {
  const out: NoteChange[] = [];
  for (const [p, t] of next) if (prev.get(p) !== t) out.push([p, t]);
  for (const p of prev.keys()) if (!next.has(p)) out.push([p, null]);
  return out;
}

/** Apply a diff; returns the same Map when nothing changed. */
export function applyNoteChanges(m: Map<number, string>, changes: NoteChange[]): Map<number, string> {
  let out: Map<number, string> | null = null;
  for (const [p, t] of changes) {
    if ((t === null && !m.has(p)) || (t !== null && m.get(p) === t)) continue;
    out ??= new Map(m);
    if (t === null || t === "") out.delete(p);
    else out.set(p, t);
  }
  return out ?? m;
}
