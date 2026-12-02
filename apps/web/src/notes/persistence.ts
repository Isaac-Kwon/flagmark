// Debounced persistence of notes/history/doc metadata (§7.1).
// 500 ms debounce; immediate flush on page switch, visibilitychange (hidden) and pagehide.
// Safety net: on hide/pagehide the unsaved pages are also mirrored synchronously into localStorage
// (WebKit may abandon an in-flight IndexedDB write on reload); see storage/pending.ts.
import { effect } from "@preact/signals";
import { DEFAULT_REVIEW_ID } from "@pdf-reviewer/core";
import { currentPage, dirtySinceExport, doc, history, notes, notesReadOnly, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { levelEnabled, logEvent } from "../debug/log";
import { notesStore } from "../storage";
import { clearPending, writePending } from "../storage/pending";
import { notesToRecord } from "./pure";
import { isStateOwner } from "../session/role";

const DEBOUNCE_MS = 500;
let timer: ReturnType<typeof setTimeout> | null = null;
let notesDirty = false;
let errorShown = false;
/** Pages changed since the last committed IndexedDB write (kept small: only these go to localStorage). */
const uncommitted = new Set<number>();
let uncommittedAll = false;

/** Mark notes/history as changed and schedule a debounced save. `page`: the changed page (omit = anything). */
export function scheduleSave(page?: number): void {
  // Detached pane windows mirror the main window, which alone persists (§5).
  if (!isStateOwner() || notesReadOnly.peek() || !doc.peek()) return;
  if (page === undefined) uncommittedAll = true;
  else uncommitted.add(page);
  notesDirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), DEBOUNCE_MS);
}

/** Synchronously mirror unsaved pages to localStorage; called when the page may be torn down. */
export function writePendingSync(): void {
  const d = doc.peek();
  if (!d || !isStateOwner() || notesReadOnly.peek() || (!notesDirty && !uncommittedAll && uncommitted.size === 0)) return;
  const cur = notes.peek();
  const pages: Record<number, string> = {};
  if (uncommittedAll) Object.assign(pages, notesToRecord(cur));
  else for (const p of uncommitted) pages[p] = cur.get(p) ?? "";
  writePending(d.sha256, { v: 1, t: Date.now(), full: uncommittedAll, pages, history: history.peek() });
}

/** Write everything pending right now. Safe to call repeatedly. */
export async function flush(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const d = doc.peek();
  if (!d || !isStateOwner() || notesReadOnly.peek()) return;
  const writeNotes = notesDirty;
  notesDirty = false;
  const wasAll = uncommittedAll;
  if (writeNotes) uncommittedAll = false;
  try {
    if (writeNotes) {
      const record = notesToRecord(notes.peek());
      const sent = [...uncommitted];
      await notesStore.saveNotes(d.sha256, DEFAULT_REVIEW_ID, {
        pages: record,
        history: history.peek(),
        updatedAt: Date.now(),
      });
      if (levelEnabled("debug")) {
        const lens = sent.slice(0, 10).map((p) => `p${p}:${(record[p] ?? "").length}`);
        logEvent("debug", "app", `notes saved (${sent.length || "all"} changed${lens.length ? `, chars ${lens.join(" ")}` : ""}${sent.length > 10 ? " ..." : ""})`);
      }
      // Committed: forget pages whose text did not change while the write was in flight.
      const now = notes.peek();
      for (const p of sent) if ((now.get(p) ?? "") === (record[p] ?? "")) uncommitted.delete(p);
      if (!notesDirty && !uncommittedAll && uncommitted.size === 0) clearPending(d.sha256);
    }
    await notesStore.putDocMeta({
      sha256: d.sha256,
      fileName: d.fileName,
      numPages: d.numPages,
      lastPage: currentPage.peek().page,
      lastOpened: Date.now(),
      unexported: dirtySinceExport.peek(),
    });
  } catch (err) {
    console.error("pdf-reviewer: save failed", err);
    notesDirty = notesDirty || writeNotes;
    uncommittedAll = uncommittedAll || wasAll;
    if (!errorShown) {
      errorShown = true;
      showStatus(t("storage.saveFailed", "Could not save notes in this browser. Export your notes to keep them."), "error");
    }
  }
}

let started = false;
export function initPersistence(): void {
  if (started) return;
  started = true;
  // Page switch (and doc open / numPages becoming known) -> immediate flush.
  effect(() => {
    const d = doc.value;
    currentPage.value.page;
    if (d) void flush();
  });
  const hide = () => {
    writePendingSync();
    void flush();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hide();
  });
  window.addEventListener("pagehide", hide);
}
