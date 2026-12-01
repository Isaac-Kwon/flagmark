// Entry points of the AI tasks (docs/LLM.md A.4) for the AI menu, its shortcuts, the right-click menu and the
// button at a selection. The task modules (kinds/*) load on first use (own chunks); this file stays small.
import { parseNote } from "@pdf-reviewer/core";
import { t } from "../app/i18n";
import { doc, notes, notesReadOnly } from "../app/state";
import { getEditor } from "../notes/controller";
import { pdfTextAvailable } from "./docText";
import { translateLanguage } from "./languages";
import { quoteBlockAt, type AskPreset } from "./tasks";

/** Quoted PDF text an Ask is about (from a PDF selection): page, its lines (§4.4) and the text. */
export interface QuoteTarget {
  page: number;
  lines: { start: number; end: number } | null;
  text: string;
}

export const hasDoc = (): boolean => !!doc.value;
export const canEditNotes = (): boolean => hasDoc() && !notesReadOnly.value && !!getEditor();

function hasQuotedComment(): boolean {
  for (const note of notes.value.values()) if (note.includes("```") || note.includes("~~~")) if (parseNote(note).comments.length) return true;
  return false;
}

/** Which tasks can run now (menu enabling; signal reads make callers re-render). */
export const can = {
  polish: canEditNotes,
  ask: (): boolean => hasDoc() && !!getEditor(),
  /** Ask about a PDF selection: needs the PDF here, not the editor. */
  askQuote: (): boolean => hasDoc() && pdfTextAvailable(),
  check: (): boolean => hasDoc() && pdfTextAvailable() && hasQuotedComment(),
  draft: (): boolean => hasDoc() && pdfTextAvailable() && !notesReadOnly.value,
};

/** Polish the comment under the notes cursor (or the selected text): queued right away, result in the AI panel. */
export function startPolish(): void {
  void import("./kinds/polish").then((m) => m.startPolish());
}

/**
 * Ask: without a preset the Ask window opens (own question). With "explain" / "consistency" the job
 * is queued right away. `quote` = a PDF selection; without it, the comment under the notes cursor.
 */
export function startAsk(preset?: Exclude<AskPreset, "custom">, quote?: QuoteTarget): void {
  void import("./kinds/ask").then((m) => (preset ? m.quickAsk(preset, quote) : m.openAskDialog(quote)));
}

/**
 * Translate: a window to pick what (selected Markdown, the comment text or its quote) and the languages, then a
 * queued job. `quote` = a PDF selection; without it, the notes selection / the comment under the cursor.
 */
export function startTranslate(quote?: QuoteTarget, scope: "any" | "note" | "quote" = "any"): void {
  void import("./kinds/translate").then((m) => m.openTranslateDialog(quote, scope));
}

/** Translate into a preset target language (AI settings) right away: no window, source language detected. */
export function startTranslateTo(to: string, quote?: QuoteTarget, scope: "any" | "note" | "quote" = "any"): void {
  void import("./kinds/translate").then((m) => m.quickTranslate(to, quote, scope));
}

/** "Translate → 한국어" style label of a preset target (language names stay in their own language). */
export function translateToLabel(code: string): string {
  return t("ai.quick.translateTo", "Translate → {language}", { language: translateLanguage(code)?.native ?? code });
}

/**
 * Where the notes selection (or caret) is: inside a quote block ("quote") or in the Markdown the user wrote
 * ("text"). The notes AI menu offers different actions for each.
 */
export function notesRegion(): "quote" | "text" {
  const ed = getEditor();
  if (!ed) return "text";
  const s = ed.getSelection();
  return quoteBlockAt(ed.getValue(), s.from, s.to) ? "quote" : "text";
}

/** Check comments against this PDF: options window, then a queued job. */
export function startCheck(): void {
  void import("./kinds/check").then((m) => m.openCheckDialog());
}

/** Suggest review comments: options window, then a queued job. */
export function startDraft(): void {
  void import("./kinds/draft").then((m) => m.openDraftDialog());
}

/** Suggest review comments for one page with the last used options: queued right away. */
export function startDraftForPage(page: number): void {
  void import("./kinds/draft").then((m) => m.draftPage(page));
}
