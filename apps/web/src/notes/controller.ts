// Binds the NotesEditor to the shared state: per-page text, page navigation, quote insertion (§4.5, §6, §8).
import { batch, effect, signal } from "@preact/signals";
import { OVERALL_NOTE, formatQuoteBlock, planQuoteInsertion } from "@pdf-reviewer/core";
import { currentPage, dirtySinceExport, doc, notes, notesEditorFocused, notesReadOnly, setCurrentPage, showStatus } from "../app/state";
import type { QuoteRequest } from "../app/actions";
import { t } from "../app/i18n";
import type { NotesEditor } from "./editor";
import { scheduleSave, flush } from "./persistence";
import { adjacentPageWithNotes } from "./pure";
import { pagesWithNotes } from "../app/state";
import { isPhone } from "../mobile/device";
import { sheetSnap } from "../mobile/sheetState";
/** Bumped when notes were changed from outside the editor (import, out-of-range moves) so the editor reloads. */
export const externalRevision = signal(0);
/** Bumped when an editor attaches or detaches (plain <-> pretty mode switch): views tied to the editor re-bind. */
export const editorRevision = signal(0);

let editor: NotesEditor | null = null;
/** Page whose text is currently in the editor. */
let editorPage = 1;
/** True once the user placed a cursor in the editor on this page (or we inserted something). */
let hasCursor = false;

export function getEditor(): NotesEditor | null {
  return editor;
}

/** The overall comment editor (notes/OverallPane.tsx), while it is shown. */
let overallEditor: NotesEditor | null = null;
/** Which notes editor had the focus last: formatting, tag, indent and list keys go to that one. */
let lastFocused: "page" | "overall" = "page";

/**
 * The editor the user is typing in: the overall comment editor when it had the focus last, else the page editor.
 * Formatting (toolbar, shortcuts), review tags, Tab indent and list continuation use it; quotes, AI and recall stay
 * on the page editor (getEditor).
 */
export function getTypingEditor(): NotesEditor | null {
  return lastFocused === "overall" && overallEditor ? overallEditor : editor;
}

export function getOverallEditor(): NotesEditor | null {
  return overallEditor;
}

/** Bind the overall comment editor to the OVERALL_NOTE entry of the notes (stored, synced and exported with them). */
export function attachOverallEditor(e: NotesEditor): () => void {
  overallEditor = e;
  e.setValue(notes.peek().get(OVERALL_NOTE) ?? "");
  const offs = [
    e.onChange((value) => {
      if (notesReadOnly.peek()) return;
      const m = new Map(notes.peek());
      if ((m.get(OVERALL_NOTE) ?? "") === value) return;
      if (value === "") m.delete(OVERALL_NOTE);
      else m.set(OVERALL_NOTE, value);
      notes.value = m;
      dirtySinceExport.value = true;
      scheduleSave(OVERALL_NOTE);
    }),
    e.onFocusChange((f) => {
      if (f) lastFocused = "overall";
    }),
    // Changes from outside this editor (import, another window, another document): show them.
    effect(() => {
      const v = notes.value.get(OVERALL_NOTE) ?? "";
      if (!e.isComposing() && e.getValue() !== v) e.setValue(v);
    }),
    effect(() => e.setReadOnly(notesReadOnly.value)),
  ];
  return () => {
    offs.forEach((f) => f());
    if (overallEditor === e) overallEditor = null;
    if (!overallEditor) lastFocused = "page";
  };
}

function syncEditor(): void {
  if (!editor) return;
  const page = currentPage.peek().page;
  if (editor.isComposing()) {
    // Never swap the text under an active IME composition; commit first, then sync.
    void editor.commitComposition().then(syncEditor);
    return;
  }
  const text = notes.peek().get(page) ?? "";
  if (page !== editorPage || editor.getValue() !== text) {
    editorPage = page;
    editor.setPage?.(page);
    editor.setValue(text);
    hasCursor = false;
  }
  void flush();
}

/** Store the editor text of the shown page into the notes Map. */
function onEditorChange(value: string): void {
  if (notesReadOnly.peek()) return;
  const m = new Map(notes.peek());
  const before = m.get(editorPage) ?? "";
  if (before === value) return;
  if (value === "") m.delete(editorPage);
  else m.set(editorPage, value);
  notes.value = m;
  dirtySinceExport.value = true;
  scheduleSave(editorPage);
}

export function attachEditor(e: NotesEditor): () => void {
  editor = e;
  editorRevision.value++;
  editorPage = currentPage.peek().page;
  e.setPage?.(editorPage);
  e.setValue(notes.peek().get(editorPage) ?? "");
  const offs = [
    e.onChange(onEditorChange),
    e.onFocusChange((f) => {
      notesEditorFocused.value = f;
      if (f) {
        hasCursor = true;
        lastFocused = "page";
      }
    }),
    effect(() => {
      currentPage.value.page;
      externalRevision.value;
      doc.value?.sessionId;
      syncEditor();
    }),
    effect(() => e.setReadOnly(notesReadOnly.value)),
  ];
  return () => {
    offs.forEach((f) => f());
    notesEditorFocused.value = false;
    if (editor === e) editor = null;
    editorRevision.value++;
  };
}

/** Replace notes from outside the editor (import, out-of-range ops). */
export function setNotesExternal(m: Map<number, string>): void {
  batch(() => {
    notes.value = m;
    dirtySinceExport.value = true;
    externalRevision.value++;
  });
  scheduleSave();
}

// ---------------------------------------------------------------------------
// Navigation

/** Change the shown page, letting an IME composition commit first (§6). */
export async function goToPage(page: number, source: "notes" | "quote" = "notes"): Promise<void> {
  await editor?.commitComposition();
  setCurrentPage(page, source);
}

/** Next / previous page. Notes are per page, so this is one page even in two-page PDF views (§6). */
export async function goPageDelta(delta: 1 | -1): Promise<void> {
  const cur = currentPage.peek().page;
  const n = doc.peek()?.numPages || Infinity;
  const target = cur + delta;
  if (target < 1 || target > n) return;
  await goToPage(target);
}

export async function goPageWithNotes(dir: 1 | -1): Promise<void> {
  const cur = currentPage.peek().page;
  const p = adjacentPageWithNotes(pagesWithNotes.peek(), cur, dir, doc.peek()?.numPages ?? 0);
  if (p === null) {
    showStatus(dir === 1 ? t("notes.noNextNotes", "No later pages with notes") : t("notes.noPrevNotes", "No earlier pages with notes"));
    return;
  }
  await goToPage(p);
}

// ---------------------------------------------------------------------------
// Quote insertion (§4.5). Requests arriving in the same task are handled as one gesture.

const pendingQuotes: QuoteRequest[] = [];

export function insertQuote(q: QuoteRequest): void {
  pendingQuotes.push(q);
  if (pendingQuotes.length === 1) queueMicrotask(processQuotes);
}

function processQuotes(): void {
  const reqs = pendingQuotes.splice(0);
  if (reqs.length === 0 || !doc.peek()) return;
  if (notesReadOnly.peek()) {
    showStatus(t("notes.readOnlyQuote", "Notes are read-only in this tab."), "error");
    return;
  }
  const n = doc.peek()!.numPages;
  const valid = reqs.filter((q) => q.page >= 1 && (n === 0 || q.page <= n));
  if (valid.length === 0) return;
  // Show the first request's page; the sync effect swaps the editor text synchronously.
  setCurrentPage(valid[0].page, "quote");
  let caret: number | null = null;
  for (const q of valid) {
    const block = formatQuoteBlock({ lines: q.lines, area: q.area, src: q.src, text: q.text, latex: q.latex });
    if (editor && editorPage === q.page) {
      const plan = planQuoteInsertion(editor.getValue(), hasCursor ? editor.getCursor() : null, block);
      editor.insertText(plan.offset, plan.insert);
      editor.setCursor(plan.cursorAfter);
      caret = plan.cursorAfter;
      hasCursor = true;
    } else {
      const m = new Map(notes.peek());
      const note = m.get(q.page) ?? "";
      const plan = planQuoteInsertion(note, null, block);
      m.set(q.page, note.slice(0, plan.offset) + plan.insert + note.slice(plan.offset));
      notes.value = m;
      dirtySinceExport.value = true;
      scheduleSave(q.page);
    }
  }
  if (caret !== null) focusForComment(caret);
}

/**
 * After a quote the caret goes where the comment is written: the blank line right below the quote block
 * (planQuoteInsertion puts cursorAfter there; the output format is unchanged). The editor is focused and the
 * caret scrolled into view, so typing continues the note. Also runs in a detached Notes window (quotes are
 * routed there over the BroadcastChannel): the window is asked to take OS focus, which the browser may deny;
 * the editor then still holds the caret and gets focus as soon as the user switches to that window.
 * Phone layout: when the Notes sheet is collapsed we open it to half height but only place the caret
 * (no focus), so the on-screen keyboard does not cover the PDF while the user is still quoting; tapping the
 * editor starts the comment. With the sheet already open the user is writing, so the editor is focused.
 */
function focusForComment(offset: number): void {
  const e = editor;
  if (!e) return;
  let focus = true;
  if (isPhone.peek()) {
    if (sheetSnap.peek() === "collapsed") {
      sheetSnap.value = "half";
      focus = false;
    }
  } else if (typeof document !== "undefined" && !document.hasFocus()) {
    try {
      window.focus();
    } catch {
      /* best effort: browsers may block focus() without a user gesture */
    }
  }
  e.focusAt(offset, focus);
}

