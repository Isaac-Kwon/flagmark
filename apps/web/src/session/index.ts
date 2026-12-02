// Pane detachment and multi-window sessions (§5). Protocol, roles and authority rules: ./protocol.ts.
import { logEvent } from "../debug/log";
import { batch, effect, signal } from "@preact/signals";
import { actions, registerActions, type QuoteRequest } from "../app/actions";
import {
  currentPage,
  dirtySinceExport,
  doc,
  history,
  notes,
  notesEditorFocused,
  notesReadOnly,
  pdfViewingPage,
  setCurrentPage,
  showStatus,
} from "../app/state";
import { t } from "../app/i18n";
import { externalRevision } from "../notes/controller";
import { installDocument } from "../notes/lifecycle";
import { scheduleSave } from "../notes/persistence";
import { goToPage } from "../notes/controller";
import { settings } from "../settings/store";
import { initNewWindowHandshake } from "./newWindow";
import {
  CLOSE_GRACE_MS,
  FIELD_OWNER,
  HEARTBEAT_MS,
  NS,
  SESSION_KEY,
  applyNoteChanges,
  channelName,
  detachedUrl,
  diffNotes,
  isEnvelope,
  type Envelope,
  type FieldName,
  type Msg,
  type NoteChange,
  type PaneName,
  type Snapshot,
  type StatePatch,
  viewerUrl,
} from "./protocol";
import { isStateOwner, windowRole } from "./role";
import { reloadIntoRelease, runningReleaseId, withReleaseHint } from "../pwa/releaseHint";
import { deliverRecall, setRecallForwarder, type RecallMsg } from "../recall/bus";

export { windowRole } from "./role";
export type { PaneName } from "./protocol";

/** Main window: the pane that currently lives in a separate window (null = normal two-pane layout). */
export const detachedPane = signal<PaneName | null>(null);
/** Detached / full-view window: link state shown while it has no document yet. */
export const detachedStatus = signal<"connecting" | "lost">("connecting");
/** Main window: a full-view window (?view=full) is open for this session. */
export const fullViewWindowOpen = signal(false);

const pageId = crypto.randomUUID();
let channel: BroadcastChannel | null = null;
let channelSid: string | null = null;
/** True while applying a message from the other window: outgoing effects must not echo it. */
let applyingRemote = false;
let localInsertQuote: (q: QuoteRequest) => void = () => {};

// Main window
let peerWin: Window | null = null;
/** The detached window has the document (quotes can be routed to it). */
let peerReady = false;
/** Last goto sequence number received from the detached window (echoed as `ack`). */
let lastSeq = 0;
/** Reloaded main window waiting for its detached window to hand the document back. */
let pending: { sid: string; pane: PaneName } | null = null;
let byeTimer: ReturnType<typeof setTimeout> | undefined;
/** The full-view window (read-only mirror, protocol.ts "viewer") and whether it has greeted us. */
let viewerWin: Window | null = null;
let viewerLinked = false;

// Detached window
let mainId: string | null = null;
let mySeq = 0;
let lastBeat = 0;
let lastHello = 0;
let closingTimer: ReturnType<typeof setTimeout> | undefined;

function envelope(msg: Msg): Envelope {
  return { ...msg, ns: NS, from: pageId } as Envelope;
}

function post(msg: Msg): void {
  try {
    channel?.postMessage(envelope(msg));
  } catch (err) {
    console.warn("[session] post failed", err);
  }
}

/** Main's heartbeat; carries its release so secondary windows can follow it (§12.3). */
function heartbeat(): Msg {
  return { type: "heartbeat", pane: detachedPane.peek(), release: runningReleaseId(), hasDoc: !!doc.peek() };
}

/**
 * A secondary window runs another release than its main window: reload into main's release, but only once main
 * holds the document (a detached window may be the one handing it back after a main reload).
 */
function followMainRelease(m: Extract<Msg, { type: "heartbeat" }>): void {
  const mine = runningReleaseId();
  if (!m.release || !mine || !m.hasDoc || m.release === mine) return;
  reloadIntoRelease(m.release);
}

function toWindow(w: Window | null | undefined, msg: Msg): boolean {
  if (!w || w.closed) return false;
  try {
    w.postMessage(envelope(msg), location.origin);
    return true;
  } catch {
    return false;
  }
}

function remote(fn: () => void): void {
  const prev = applyingRemote;
  applyingRemote = true;
  try {
    batch(fn);
  } finally {
    applyingRemote = prev;
  }
}

function tryFocus(w: Window | null | undefined): void {
  try {
    w?.focus();
  } catch {
    /* focus is best effort (§5) */
  }
}

// ---------------------------------------------------------------------------------------------
// Shared state mirroring

/** True if this window shows pane `p`. */
function showsPane(p: PaneName): boolean {
  if (windowRole.kind === "viewer") return false;
  return windowRole.kind === "detached" ? windowRole.pane === p : detachedPane.peek() !== p;
}

function owns(f: FieldName): boolean {
  const o = FIELD_OWNER[f];
  if (o === "any") return true;
  if (o === "main") return isStateOwner();
  return showsPane(o);
}

function accepts(f: FieldName): boolean {
  return FIELD_OWNER[f] === "any" || !owns(f);
}

/**
 * Changes are mirrored only while another window of this session exists (a detached pane or the full-view
 * window). The full-view window itself never mirrors anything back: it is read-only.
 */
function linked(): boolean {
  if (!channel || windowRole.kind === "viewer") return false;
  return windowRole.kind === "detached" ? doc.peek() !== null : detachedPane.peek() !== null || viewerLinked;
}

const FIELDS: { [K in FieldName]-?: { get(): StatePatch[K]; set(v: StatePatch[K]): void } } = {
  history: { get: () => history.value, set: (v) => (history.value = v ?? []) },
  dirty: { get: () => dirtySinceExport.value, set: (v) => (dirtySinceExport.value = !!v) },
  readOnly: { get: () => notesReadOnly.value, set: (v) => (notesReadOnly.value = !!v) },
  viewing: { get: () => pdfViewingPage.value, set: (v) => (pdfViewingPage.value = v ?? null) },
  focused: { get: () => notesEditorFocused.value, set: (v) => (notesEditorFocused.value = !!v) },
  numPages: {
    get: () => doc.value?.numPages ?? 0,
    set: (n) => {
      const d = doc.peek();
      if (d && n && d.numPages !== n) doc.value = { ...d, numPages: n };
    },
  },
};

function installOutgoing(): void {
  let lastNotes = notes.peek();
  effect(() => {
    const m = notes.value;
    const prev = lastNotes;
    lastNotes = m;
    if (m === prev || applyingRemote || !linked()) return;
    const changes = diffNotes(prev, m);
    if (changes.length > 0) post({ type: "notes-changed", changes });
  });
  effect(() => {
    const { page, source } = currentPage.value;
    if (applyingRemote || !linked()) return;
    if (windowRole.kind === "detached") post({ type: "goto", page, source, seq: ++mySeq });
    else post({ type: "goto", page, source, ack: lastSeq });
  });
  for (const k of Object.keys(FIELDS) as FieldName[]) {
    let last = FIELDS[k].get();
    effect(() => {
      const v = FIELDS[k].get();
      if (Object.is(v, last)) return;
      last = v;
      if (applyingRemote || !linked() || !owns(k)) return;
      post({ type: "state", patch: { [k]: v } as StatePatch });
    });
  }
}

function applyNotes(changes: NoteChange[]): void {
  const before = notes.peek();
  const next = applyNoteChanges(before, changes);
  if (next === before) return;
  const shown = currentPage.peek().page;
  remote(() => {
    notes.value = next;
    // Reload the editor only when its own page changed remotely (keeps undo history otherwise).
    if (changes.some(([p]) => p === shown)) externalRevision.value++;
  });
  if (isStateOwner()) for (const [p] of changes) scheduleSave(p);
}

function applyState(patch: StatePatch): void {
  remote(() => {
    for (const k of Object.keys(patch) as FieldName[]) {
      if (k in FIELDS && accepts(k)) FIELDS[k].set(patch[k] as never);
    }
  });
  if (isStateOwner() && "history" in patch) scheduleSave();
}

function snapshot(): Snapshot | null {
  const d = doc.peek();
  if (!d) return null;
  return {
    sessionId: d.sessionId,
    fileName: d.fileName,
    sha256: d.sha256,
    numPages: d.numPages,
    notes: [...notes.peek()],
    history: history.peek(),
    dirty: dirtySinceExport.peek(),
    page: currentPage.peek(),
    readOnly: notesReadOnly.peek(),
    viewing: pdfViewingPage.peek(),
    focused: notesEditorFocused.peek(),
  };
}

/** Quotes go to the window that owns the Notes textarea so the insertion is undoable there (§4.5). */
function installQuoteRouting(): void {
  localInsertQuote = actions.insertQuote;
  const outbox: QuoteRequest[] = [];
  registerActions({
    insertQuote(q: QuoteRequest) {
      if (windowRole.kind !== "detached" && peerWin?.closed && detachedPane.peek()) reattach();
      const toPeer =
        windowRole.kind === "detached" ? windowRole.pane === "pdf" : detachedPane.peek() === "notes" && peerReady;
      if (!toPeer) {
        localInsertQuote(q);
        return;
      }
      outbox.push(q);
      if (outbox.length > 1) return;
      // Still inside the user gesture: try to bring the Notes window forward (§5); failure is fine.
      tryFocus(windowRole.kind === "detached" ? (window.opener as Window | null) : peerWin);
      queueMicrotask(() => post({ type: "quote", quotes: outbox.splice(0) }));
    },
  });
}

/** Recall requests (§8.1) go to the window showing the pane that handles them. */
const recallPane = (m: RecallMsg): PaneName => (m.kind === "highlight" ? "pdf" : "notes");

function installRecallRouting(): void {
  setRecallForwarder((m) => {
    // The full-view window shows no pane: card -> PDF requests always go to the session.
    if (windowRole.kind === "viewer") {
      if (!channel || m.kind !== "highlight") return false;
      post({ type: "recall", recall: m });
      return true;
    }
    if (!linked() || showsPane(recallPane(m))) return false;
    if (m.kind === "reveal") tryFocus(windowRole.kind === "detached" ? (window.opener as Window | null) : peerWin);
    post({ type: "recall", recall: m });
    return true;
  });
}

function onRecallMessage(m: RecallMsg): void {
  if (showsPane(recallPane(m))) deliverRecall(m);
}

// ---------------------------------------------------------------------------------------------
// Main window

function readStored(): { sid: string; pane: PaneName | null } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null");
    if (v && typeof v.sid === "string" && (v.pane === null || v.pane === "notes" || v.pane === "pdf")) return v;
  } catch {
    /* ignore */
  }
  return null;
}

function writeStored(v: { sid: string; pane: PaneName | null } | null): void {
  try {
    if (v) sessionStorage.setItem(SESSION_KEY, JSON.stringify(v));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: a reload then loses the detached window link */
  }
}

function useChannel(sid: string | null): void {
  if (sid === channelSid) return;
  if (channel) {
    // Abandoning a session (main only): its detached window closes itself after the grace period.
    if (isStateOwner()) post({ type: "closing" });
    channel.close();
  }
  channel = null;
  channelSid = sid;
  if (!sid) return;
  channel = new BroadcastChannel(channelName(sid));
  channel.onmessage = (e: MessageEvent) => onMessage(e.data, null);
  if (isStateOwner()) post(heartbeat());
}

/** Open pane `pane` in a new window. Must run synchronously inside the click handler (§5). */
export function detach(pane: PaneName): void {
  const d = doc.peek();
  if (!d || windowRole.kind === "detached" || detachedPane.peek()) return;
  logEvent("info", "app", `detach ${pane}`);
  // A detached Notes window shows the full view beside the editor (NotesPane split) unless that is turned off.
  const size =
    pane === "notes" ? (settings.peek().notesFullViewSplit ? "width=1120,height=860" : "width=560,height=820") : "width=900,height=1000";
  let w: Window | null = null;
  try {
    w = window.open(withReleaseHint(detachedUrl(import.meta.env.BASE_URL, pane, d.sessionId)), `pdf-reviewer-${pane}-${d.sessionId}`, `popup,${size}`);
  } catch {
    w = null;
  }
  if (!w) {
    showStatus(t("detach.blocked", "The browser blocked the new window. Allow pop-ups for this site and try again."), "error");
    return;
  }
  peerWin = w;
  peerReady = false;
  lastSeq = 0;
  batch(() => {
    detachedPane.value = pane;
    if (pane === "notes") notesEditorFocused.value = false;
  });
}

/** Back to the two-pane layout in the main window. */
function reattach(): void {
  clearTimeout(byeTimer);
  peerWin = null;
  peerReady = false;
  batch(() => {
    detachedPane.value = null;
    // The departed window may have left these set; reset so scroll-follow works again (§6).
    notesEditorFocused.value = false;
    pdfViewingPage.value = null;
  });
}

/** Main window's "bring back" button: close the detached window and restore the layout. */
export function requestAttach(): void {
  logEvent("info", "app", "attach requested");
  post({ type: "attach-request" });
  try {
    peerWin?.close();
  } catch {
    /* ignore */
  }
  reattach();
}

function sendInit(): void {
  const s = snapshot();
  const d = doc.peek();
  if (!s || !d) return;
  const msg: Msg = { type: "init", snapshot: s, blob: d.blob, ack: lastSeq };
  if (!toWindow(peerWin, msg)) post(msg);
  peerReady = true;
}

async function adopt(s: Snapshot, blob: Blob): Promise<void> {
  pending = null;
  // sha256 comes from the session that hashed it; this is the same Blob, so no re-hash.
  try {
    await installDocument({ blob, fileName: s.fileName, sha256: s.sha256, sessionId: s.sessionId }, () => {
      // The detached window's mirror is at least as new as anything persisted before the reload.
      notes.value = new Map(s.notes);
      history.value = s.history;
      dirtySinceExport.value = s.dirty;
      currentPage.value = s.page;
      const d = doc.peek();
      if (d && s.numPages) doc.value = { ...d, numPages: s.numPages };
    });
  } catch (err) {
    console.error("[session] could not restore the document", err);
    showStatus(t("open.failed", "Could not open the file: {msg}", { msg: String((err as Error)?.message ?? err) }), "error");
    return;
  }
  if (doc.peek()?.sessionId === s.sessionId) {
    peerReady = true;
    scheduleSave();
  }
}

function onHello(m: Extract<Msg, { type: "hello" }>, source: Window | null): void {
  const sid = doc.peek()?.sessionId ?? pending?.sid;
  if (m.sessionId !== sid) return;
  clearTimeout(byeTimer);
  if (source) peerWin = source;
  lastSeq = m.seq;
  detachedPane.value = m.pane;
  if (!doc.peek()) {
    if (m.snapshot && m.blob) void adopt(m.snapshot, m.blob);
    return;
  }
  if (m.snapshot) peerReady = true;
  else sendInit();
}

function onMainMessage(m: Envelope, source: Window | null): void {
  switch (m.type) {
    case "hello":
      onHello(m, source);
      break;
    case "notes-changed":
      applyNotes(m.changes);
      break;
    case "goto": {
      if (typeof m.seq === "number") lastSeq = m.seq;
      remote(() => setCurrentPage(m.page, m.source));
      const cp = currentPage.peek();
      post({ type: "goto", page: cp.page, source: cp.source, ack: lastSeq });
      break;
    }
    case "state":
      applyState(m.patch);
      break;
    case "quote":
      for (const q of m.quotes) localInsertQuote(q);
      break;
    case "recall":
      onRecallMessage(m.recall);
      break;
    case "attach":
      if (detachedPane.peek()) reattach();
      break;
    case "bye":
      // Close or reload of the detached window; closing is detected via peerWin.closed (poll below).
      peerReady = false;
      clearTimeout(byeTimer);
      if (!peerWin) byeTimer = setTimeout(() => !peerReady && detachedPane.peek() && reattach(), 3000);
      break;
    case "launch-files":
      // §12.1: files a detached window received go through the main window (-> a new window each).
      void actions.openFiles(m.files);
      break;
    case "view-hello":
      onViewHello(m, source);
      break;
    case "view-goto":
      // Not remote(): the page change is broadcast to every window (detached pane, viewer) like a Notes switch.
      if (viewerLinked) void goToPage(m.page);
      break;
    case "view-bye":
      viewerLinked = false;
      break;
  }
}

// ---- Full-view window (main side) ------------------------------------------------------------

function onViewHello(m: Extract<Msg, { type: "view-hello" }>, source: Window | null): void {
  if (m.sessionId !== doc.peek()?.sessionId) return;
  if (source) viewerWin = source;
  viewerLinked = true;
  fullViewWindowOpen.value = true;
  const s = snapshot();
  if (!s) return;
  const msg: Msg = { type: "view-init", snapshot: s };
  if (!toWindow(viewerWin, msg)) post(msg);
}

function unlinkViewer(): void {
  viewerWin = null;
  viewerLinked = false;
  fullViewWindowOpen.value = false;
}

/**
 * Open the full view of this window's document in its own window, or focus it when it is already open.
 * Must run synchronously inside the click / menu handler (popup blockers, §5).
 */
export function openFullViewWindow(): void {
  const d = doc.peek();
  if (!d || !isStateOwner()) return;
  logEvent("info", "app", "open full view window");
  if (viewerWin && !viewerWin.closed) {
    tryFocus(viewerWin);
    return;
  }
  let w: Window | null = null;
  try {
    w = window.open(withReleaseHint(viewerUrl(import.meta.env.BASE_URL, d.sessionId)), `pdf-reviewer-fullview-${d.sessionId}`, "popup,width=820,height=900");
  } catch {
    w = null;
  }
  if (!w) {
    showStatus(t("detach.blocked", "The browser blocked the new window. Allow pop-ups for this site and try again."), "error");
    return;
  }
  viewerWin = w;
  viewerLinked = false;
  fullViewWindowOpen.value = true;
}

function initMain(): void {
  let stored = readStored();
  if (windowRole.kind === "incoming") stored = null; // sessionStorage was copied from the opener
  if (stored?.pane) {
    // Reloaded while a pane was detached: keep the layout and ask that window for the document.
    pending = { sid: stored.sid, pane: stored.pane };
    detachedPane.value = stored.pane;
    setTimeout(() => {
      if (pending && !doc.peek()) {
        pending = null;
        detachedPane.value = null;
        writeStored(null);
        useChannel(null);
      }
    }, CLOSE_GRACE_MS + 1000);
  } else {
    writeStored(null);
  }

  let lastSid: string | null = null;
  effect(() => {
    const d = doc.value;
    const pane = detachedPane.value;
    // Another document replaced this window's one (§5): its detached pane / full-view windows belong to the old
    // session, so close them and take the pane back (they would only show the old document).
    // Also when the document was closed (File ▸ Close PDF): d is null.
    if (lastSid && (!d || d.sessionId !== lastSid) && windowRole.kind !== "detached" && windowRole.kind !== "viewer") {
      if (detachedPane.peek()) requestAttach();
      if (viewerWin) {
        try {
          viewerWin.close();
        } catch {
          /* ignore */
        }
        unlinkViewer();
      }
    }
    lastSid = d ? d.sessionId : null;
    if (d) {
      if (pending && pending.sid !== d.sessionId) {
        pending = null;
        if (!peerWin) detachedPane.value = null;
      }
      writeStored({ sid: d.sessionId, pane });
    }
    useChannel(d?.sessionId ?? pending?.sid ?? null);
  });

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    if (isEnvelope(e.data) && (e.data.type === "hello" || e.data.type === "launch-files" || e.data.type === "view-hello")) {
      onMessage(e.data, e.source as Window | null);
    }
  });
  setInterval(() => {
    if (channel) post(heartbeat());
  }, HEARTBEAT_MS);
  setInterval(() => {
    if (peerWin?.closed && detachedPane.peek()) reattach();
    if (viewerWin?.closed) unlinkViewer();
  }, 1000);
  window.addEventListener("pagehide", () => post({ type: "closing" }));
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && channel) post(heartbeat());
  });
}

// ---------------------------------------------------------------------------------------------
// Detached window

function sendHello(): void {
  if (windowRole.kind !== "detached") return;
  lastHello = Date.now();
  const d = doc.peek();
  const msg: Msg = {
    type: "hello",
    sessionId: windowRole.sessionId,
    pane: windowRole.pane,
    seq: mySeq,
    snapshot: snapshot(),
    blob: d?.blob ?? null,
  };
  if (!toWindow(window.opener as Window | null, msg)) post(msg);
}

function applySnapshot(s: Snapshot, blob: Blob): void {
  remote(() => {
    const cur = doc.peek();
    if (!cur || cur.sessionId !== s.sessionId) {
      doc.value = { sessionId: s.sessionId, fileName: s.fileName, sha256: s.sha256, blob, numPages: s.numPages };
    }
    notes.value = new Map(s.notes);
    history.value = s.history;
    dirtySinceExport.value = s.dirty;
    currentPage.value = s.page;
    notesReadOnly.value = s.readOnly;
    if (accepts("viewing")) pdfViewingPage.value = s.viewing;
    if (accepts("focused")) notesEditorFocused.value = s.focused;
    externalRevision.value++;
  });
}

function onDetachedMessage(m: Envelope): void {
  if (windowRole.kind !== "detached") return;
  switch (m.type) {
    case "heartbeat":
      lastBeat = Date.now();
      clearTimeout(closingTimer);
      followMainRelease(m);
      if (mainId === null) mainId = m.from;
      if (m.from !== mainId || (!doc.peek() && lastBeat - lastHello > 3000)) {
        // A new main page load (= main was reloaded): reconnect and hand our document back.
        mainId = m.from;
        sendHello();
      }
      break;
    case "closing": {
      const at = Date.now();
      clearTimeout(closingTimer);
      closingTimer = setTimeout(() => {
        if (lastBeat < at) window.close();
      }, CLOSE_GRACE_MS);
      break;
    }
    case "init":
      mainId = m.from;
      mySeq = m.ack;
      applySnapshot(m.snapshot, m.blob);
      break;
    case "notes-changed":
      applyNotes(m.changes);
      break;
    case "goto":
      // Ignore main's state until it has seen our latest page intent (see protocol.ts).
      if ((m.ack ?? 0) < mySeq) return;
      remote(() => setCurrentPage(m.page, m.source));
      break;
    case "state":
      applyState(m.patch);
      break;
    case "quote":
      if (windowRole.pane === "notes") for (const q of m.quotes) localInsertQuote(q);
      break;
    case "recall":
      onRecallMessage(m.recall);
      break;
    case "attach-request":
      window.close();
      break;
  }
}

/** Detached window's "Attach" button. */
export function attachFromDetached(): void {
  logEvent("info", "app", "attach from detached window");
  post({ type: "attach" });
  // Close after the click event has finished dispatching (closing synchronously inside the handler tears the
  // page down mid-event, which also breaks automation that waits for the click to complete).
  setTimeout(() => window.close(), 0);
}

function initDetached(): void {
  if (windowRole.kind !== "detached") return;
  const bootAt = Date.now();
  useChannel(windowRole.sessionId);
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.origin === location.origin) onMessage(e.data, e.source as Window | null);
  });
  // Files dropped here or delivered by the OS (launchQueue) belong to the main window (§12.1).
  registerActions({
    openFile: async (file: File) => {
      const msg: Msg = { type: "launch-files", files: [file] };
      if (!toWindow(window.opener as Window | null, msg)) post(msg);
    },
    openFiles: async (files: readonly File[]) => {
      const msg: Msg = { type: "launch-files", files: [...files] };
      if (!toWindow(window.opener as Window | null, msg)) post(msg);
    },
  });
  window.addEventListener("pagehide", () => post({ type: "bye" }));
  // Secondary close signal: a reload keeps the opener browsing context; closing the main window
  // discards it (window.opener turns null or .closed). The heartbeat protocol stays the primary path.
  const hadOpener = !!window.opener;
  setInterval(() => {
    const opener = window.opener as Window | null;
    if (opener?.closed || (hadOpener && !opener)) window.close();
    if (!doc.peek() && Date.now() - bootAt > 8000) detachedStatus.value = "lost";
  }, 1000);
  const label = windowRole.pane === "notes" ? t("detach.notesTitle", "Notes") : "PDF";
  effect(() => {
    const name = doc.value?.fileName;
    document.title = name ? `${label} · ${name} — PDF Reviewer` : `${label} — PDF Reviewer`;
  });
  sendHello();
}

// ---------------------------------------------------------------------------------------------
// Full-view window (read-only mirror; protocol.ts "viewer")

function sendViewHello(): void {
  if (windowRole.kind !== "viewer") return;
  lastHello = Date.now();
  const msg: Msg = { type: "view-hello", sessionId: windowRole.sessionId };
  if (!toWindow(window.opener as Window | null, msg)) post(msg);
}

/** Full-view window: ask the main window to show `page` (PDF + Notes); our page follows its broadcast. */
export function requestMainPage(page: number): void {
  if (windowRole.kind !== "viewer") return;
  post({ type: "view-goto", page });
}

function applyViewerSnapshot(s: Snapshot): void {
  remote(() => {
    const cur = doc.peek();
    if (!cur || cur.sessionId !== s.sessionId) {
      // The full view needs no PDF bytes: an empty Blob keeps the OpenDoc shape.
      doc.value = { sessionId: s.sessionId, fileName: s.fileName, sha256: s.sha256, blob: new Blob([]), numPages: s.numPages };
    } else if (s.numPages && cur.numPages !== s.numPages) {
      doc.value = { ...cur, numPages: s.numPages };
    }
    notes.value = new Map(s.notes);
    history.value = s.history;
    dirtySinceExport.value = s.dirty;
    currentPage.value = s.page;
    notesReadOnly.value = s.readOnly;
  });
}

function onViewerMessage(m: Envelope): void {
  switch (m.type) {
    case "heartbeat":
      lastBeat = Date.now();
      clearTimeout(closingTimer);
      followMainRelease(m);
      if (mainId === null) mainId = m.from;
      if (m.from !== mainId || (!doc.peek() && lastBeat - lastHello > 3000)) {
        // A new main page load (main was reloaded and kept this session): greet it again.
        mainId = m.from;
        sendViewHello();
      }
      break;
    case "closing": {
      const at = Date.now();
      clearTimeout(closingTimer);
      closingTimer = setTimeout(() => {
        if (lastBeat < at) window.close();
      }, CLOSE_GRACE_MS);
      break;
    }
    case "view-init":
      mainId = m.from;
      applyViewerSnapshot(m.snapshot);
      break;
    case "notes-changed":
      if (doc.peek()) applyNotes(m.changes);
      break;
    case "goto":
      if (doc.peek()) remote(() => setCurrentPage(m.page, m.source));
      break;
    case "state":
      if (doc.peek()) applyState(m.patch);
      break;
  }
}

function initViewer(): void {
  if (windowRole.kind !== "viewer") return;
  const bootAt = Date.now();
  useChannel(windowRole.sessionId);
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.origin === location.origin) onMessage(e.data, e.source as Window | null);
  });
  // Files dropped here belong to the main window (§12.1); a review import only makes sense there too.
  registerActions({
    openFile: async (file: File) => {
      const msg: Msg = { type: "launch-files", files: [file] };
      if (!toWindow(window.opener as Window | null, msg)) post(msg);
    },
    openFiles: async (files: readonly File[]) => {
      const msg: Msg = { type: "launch-files", files: [...files] };
      if (!toWindow(window.opener as Window | null, msg)) post(msg);
    },
    importReview: async () => {},
  });
  window.addEventListener("pagehide", () => post({ type: "view-bye" }));
  // Secondary close signal (as for detached panes): the main window's browsing context is gone.
  const hadOpener = !!window.opener;
  setInterval(() => {
    const opener = window.opener as Window | null;
    if (opener?.closed || (hadOpener && !opener)) window.close();
    if (!doc.peek() && Date.now() - bootAt > 8000) detachedStatus.value = "lost";
  }, 1000);
  effect(() => {
    const name = doc.value?.fileName;
    const label = t("full.title", "Full view");
    document.title = name ? `${label} · ${name} — PDF Reviewer` : `${label} — PDF Reviewer`;
  });
  sendViewHello();
}

// ---------------------------------------------------------------------------------------------

function onMessage(data: unknown, source: Window | null): void {
  if (!isEnvelope(data) || data.from === pageId) return;
  if (windowRole.kind === "detached") onDetachedMessage(data);
  else if (windowRole.kind === "viewer") onViewerMessage(data);
  else onMainMessage(data, source);
}

let started = false;
export function initSession(): void {
  if (started || typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  // The AI panel window takes no part in review sessions (ai/bridge.ts has its own channel).
  if (windowRole.kind === "ai") return;
  started = true;
  installQuoteRouting();
  installRecallRouting();
  installOutgoing();
  initNewWindowHandshake();
  if (windowRole.kind === "detached") initDetached();
  else if (windowRole.kind === "viewer") initViewer();
  else initMain();
}
