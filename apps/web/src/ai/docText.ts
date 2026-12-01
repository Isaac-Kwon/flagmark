// Text of the open PDF for AI requests (docs/LLM.md A.0: the app's own line-numbered text, never the PDF bytes),
// and writes into notes that keep the editor's undo history where possible.
import { pageLineTexts } from "@pdf-reviewer/core";
import { currentPage, dirtySinceExport, doc, notes, notesReadOnly } from "../app/state";
import { getActivePdf, getPageLines } from "../pdf/lineCache";
import { getEditor } from "../notes/controller";
import { scheduleSave } from "../notes/persistence";
import { formatPageText } from "./tasks";

/** The PDF of the open document is loaded in this window (a detached Notes window has none). */
export function pdfTextAvailable(): boolean {
  const a = getActivePdf();
  const d = doc.value;
  return !!a && !!d && a.sha256 === d.sha256;
}

export function numPages(): number {
  return getActivePdf()?.pdf.numPages ?? 0;
}

/** Line texts of one page (§4.4), or null when the PDF is not available here. */
export async function pageLines(page: number): Promise<string[] | null> {
  if (!pdfTextAvailable() || page < 1 || page > numPages()) return null;
  try {
    return pageLineTexts((await getPageLines(page)).pageLines);
  } catch {
    return null;
  }
}

/**
 * Line-numbered context around a quote: the quoted lines ± `pad` lines, or the whole page when no range is known.
 * Null when the PDF is not available.
 */
export async function contextAround(page: number, range: { start: number; end: number } | null, pad = 12): Promise<string | null> {
  const lines = await pageLines(page);
  if (!lines) return null;
  if (!range) return formatPageText(page, lines);
  return formatPageText(page, lines, range.start - pad, range.end + pad);
}

/** Every page's line texts, with progress. Stops (returns null) when the document changes or `signal` aborts. */
export async function allPageLines(onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ page: number; lines: string[] }[] | null> {
  const sha = doc.peek()?.sha256;
  const n = numPages();
  const out: { page: number; lines: string[] }[] = [];
  for (let p = 1; p <= n; p++) {
    if (signal?.aborted || doc.peek()?.sha256 !== sha) return null;
    const lines = await pageLines(p);
    out.push({ page: p, lines: lines ?? [] });
    onProgress?.(p, n);
  }
  return out;
}

export function notesWritable(): boolean {
  return !!doc.peek() && !notesReadOnly.peek();
}

/**
 * Replace [from, to) of `page`'s note, but only when that range still holds `expected` (the text the AI worked on).
 * In the editor this is one undoable edit. Returns false when the note changed meanwhile.
 */
export function replaceInNote(page: number, from: number, to: number, expected: string, insert: string): boolean {
  if (!notesWritable()) return false;
  const ed = getEditor();
  if (ed && currentPage.peek().page === page) {
    const cur = ed.getValue();
    if (cur.slice(from, to) !== expected) return false;
    ed.replaceRange(from, to, insert, from + insert.length, from + insert.length);
    return true;
  }
  const note = notes.peek().get(page) ?? "";
  if (note.slice(from, to) !== expected) return false;
  writeNote(page, note.slice(0, from) + insert + note.slice(to));
  return true;
}

/** Insert text at an offset of `page`'s note (editor: one undoable edit). */
export function insertInNote(page: number, offset: number, text: string): boolean {
  if (!notesWritable()) return false;
  const ed = getEditor();
  if (ed && currentPage.peek().page === page) {
    ed.insertText(Math.min(offset, ed.getValue().length), text);
    return true;
  }
  const note = notes.peek().get(page) ?? "";
  const at = Math.min(offset, note.length);
  writeNote(page, note.slice(0, at) + text + note.slice(at));
  return true;
}

/** Append a block at the end of `page`'s note, separated by a blank line. */
export function appendToNote(page: number, block: string): boolean {
  const ed = getEditor();
  const note = ed && currentPage.peek().page === page ? ed.getValue() : (notes.peek().get(page) ?? "");
  const trimmedEnd = note.replace(/\s+$/, "");
  const sep = trimmedEnd ? "\n\n" : "";
  if (ed && currentPage.peek().page === page) {
    if (!notesWritable()) return false;
    ed.replaceRange(trimmedEnd.length, note.length, sep + block + "\n", trimmedEnd.length + sep.length + block.length, trimmedEnd.length + sep.length + block.length);
    return true;
  }
  if (!notesWritable()) return false;
  writeNote(page, trimmedEnd + sep + block + "\n");
  return true;
}

function writeNote(page: number, text: string): void {
  const m = new Map(notes.peek());
  if (text === "") m.delete(page);
  else m.set(page, text);
  notes.value = m;
  dirtySinceExport.value = true;
  scheduleSave(page);
}
