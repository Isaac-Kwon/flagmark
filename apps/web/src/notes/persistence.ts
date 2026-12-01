// Debounced persistence of notes/history/doc metadata (§7.1).
// 500 ms debounce; immediate flush on page switch, visibilitychange (hidden) and pagehide.
import { effect } from "@preact/signals";
import { DEFAULT_REVIEW_ID } from "@pdf-reviewer/core";
import { currentPage, doc, history, notes, notesReadOnly, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { notesStore } from "../storage";
import { notesToRecord } from "./pure";

const DEBOUNCE_MS = 500;
let timer: ReturnType<typeof setTimeout> | null = null;
let notesDirty = false;
let errorShown = false;

/** Mark notes/history as changed and schedule a debounced save. */
export function scheduleSave(): void {
  if (notesReadOnly.peek() || !doc.peek()) return;
  notesDirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), DEBOUNCE_MS);
}

/** Write everything pending right now. Safe to call repeatedly. */
export async function flush(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const d = doc.peek();
  if (!d || notesReadOnly.peek()) return;
  const writeNotes = notesDirty;
  notesDirty = false;
  try {
    if (writeNotes) {
      await notesStore.saveNotes(d.sha256, DEFAULT_REVIEW_ID, {
        pages: notesToRecord(notes.peek()),
        history: history.peek(),
        updatedAt: Date.now(),
      });
    }
    await notesStore.putDocMeta({
      sha256: d.sha256,
      fileName: d.fileName,
      numPages: d.numPages,
      lastPage: currentPage.peek().page,
      lastOpened: Date.now(),
    });
  } catch (err) {
    console.error("pdf-reviewer: save failed", err);
    notesDirty = notesDirty || writeNotes;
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
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flush();
  });
  window.addEventListener("pagehide", () => void flush());
}
