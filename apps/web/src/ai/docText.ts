// Text of the open PDF for AI requests (docs/LLM.md A.0: the app's own line-numbered text, never the PDF bytes),
// and writes into notes that keep the editor's undo history where possible.
import { pageLineTexts } from "@pdf-reviewer/core";
import { currentPage, dirtySinceExport, doc, notes, notesReadOnly } from "../app/state";
import { getActivePdf, getPageLines } from "../pdf/lineCache";
import { getEditor } from "../notes/controller";
import { scheduleSave } from "../notes/persistence";
import { formatPageText, relocateRange } from "./tasks";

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

/** Outline entries handed to the AI at most (huge bookmark trees are cut). */
const MAX_OUTLINE = 300;

/**
 * The PDF's outline (bookmarks) flattened in reading order, with the page each entry points to (null when its
 * destination can't be resolved, e.g. a URL). Null when the PDF is not available here; [] when it has none.
 */
export async function documentOutline(): Promise<{ title: string; page: number | null; depth: number }[] | null> {
  if (!pdfTextAvailable()) return null;
  const pdf = getActivePdf()!.pdf;
  type Node = { title: string; dest: string | unknown[] | null; items?: Node[] };
  let raw: Node[] | null;
  try {
    raw = (await pdf.getOutline()) as unknown as Node[] | null;
  } catch {
    return [];
  }
  const flat: { title: string; dest: Node["dest"]; depth: number }[] = [];
  const walk = (nodes: Node[], depth: number) => {
    for (const n of nodes) {
      if (flat.length >= MAX_OUTLINE) return;
      flat.push({ title: n.title.replace(/\s+/g, " ").trim(), dest: n.dest, depth });
      walk(n.items ?? [], depth + 1);
    }
  };
  walk(raw ?? [], 0);
  const pageOf = async (dest: Node["dest"]): Promise<number | null> => {
    try {
      const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
      const ref = Array.isArray(explicit) ? explicit[0] : null;
      if (typeof ref === "number") return ref + 1;
      if (ref && typeof ref === "object") return (await pdf.getPageIndex(ref as Parameters<typeof pdf.getPageIndex>[0])) + 1;
    } catch {
      /* unresolvable destination */
    }
    return null;
  };
  return Promise.all(flat.map(async (e) => ({ title: e.title, page: await pageOf(e.dest), depth: e.depth })));
}

export function notesWritable(): boolean {
  return !!doc.peek() && !notesReadOnly.peek();
}

/**
 * Replace the text the AI worked on (`expected`, found at [from, to) when the job started) in `page`'s note. If the
 * user edited the note meanwhile, the text is looked up again (nearest occurrence). In the editor this is one
 * undoable edit. Returns false when that text is no longer in the note.
 */
export function replaceInNote(page: number, from: number, to: number, expected: string, insert: string): boolean {
  if (!notesWritable() || to - from !== expected.length) return false;
  const ed = getEditor();
  if (ed && currentPage.peek().page === page) {
    const at = relocateRange(ed.getValue(), from, expected);
    if (at === null) return false;
    ed.replaceRange(at, at + expected.length, insert, at + insert.length, at + insert.length);
    return true;
  }
  const note = notes.peek().get(page) ?? "";
  const at = relocateRange(note, from, expected);
  if (at === null) return false;
  writeNote(page, note.slice(0, at) + insert + note.slice(at + expected.length));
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
