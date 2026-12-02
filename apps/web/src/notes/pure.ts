// Pure helpers for the Notes pane (DOM-free; unit tested in apps/web/test/notes-pure.test.ts).
import type { HistoryEntry, PageNotes } from "@pdf-reviewer/core";

export const isBlank = (s: string | undefined): boolean => !s || s.trim() === "";

/** Next/previous page that has a non-blank note, or null. */
export function adjacentPageWithNotes(pages: Iterable<number>, current: number, dir: 1 | -1, numPages: number): number | null {
  let best: number | null = null;
  for (const p of pages) {
    if (numPages > 0 && p > numPages) continue;
    if (dir === 1 ? p > current : p < current) {
      if (best === null || (dir === 1 ? p < best : p > best)) best = p;
    }
  }
  return best;
}

/** Pages with non-blank notes beyond the PDF's page count (sorted). Empty while numPages is unknown. */
export function outOfRangePages(notes: PageNotes, numPages: number): number[] {
  if (numPages <= 0) return [];
  return [...notes.entries()]
    .filter(([p, t]) => p > numPages && !isBlank(t))
    .map(([p]) => p)
    .sort((a, b) => a - b);
}

export function joinNotes(a: string, b: string): string {
  if (isBlank(a)) return b;
  if (isBlank(b)) return a;
  return a.replace(/\s+$/, "") + "\n\n" + b.replace(/^\s+/, "");
}

/** Pages that exist (non-blank) both in `current` and `imported`. */
export function conflictingPages(current: PageNotes, imported: PageNotes): number[] {
  return [...imported.entries()]
    .filter(([p, t]) => !isBlank(t) && !isBlank(current.get(p)))
    .map(([p]) => p)
    .sort((a, b) => a - b);
}

/** Apply an import. Pages that do not conflict are simply added. Returns a new Map. */
export function mergeImportedNotes(current: PageNotes, imported: PageNotes, mode: "append" | "replace"): PageNotes {
  const out = new Map(current);
  for (const [p, t] of imported) {
    if (isBlank(t)) continue;
    const cur = out.get(p);
    out.set(p, mode === "append" && !isBlank(cur) ? joinNotes(cur!, t) : t);
  }
  return out;
}

const histKey = (h: HistoryEntry) => `${h.time}|${h.name ?? ""}|${h.hash8}`;

/**
 * History policy on import: the imported history is authoritative and comes first; current entries
 * that are not already in it are kept after it. If the current history is empty this equals the imported one.
 */
export function mergeHistory(current: HistoryEntry[], imported: HistoryEntry[]): HistoryEntry[] {
  const seen = new Set(imported.map(histKey));
  return [...imported, ...current.filter((h) => !seen.has(histKey(h)))];
}

/** Does the review header hash (possibly 8-char prefix) refer to this PDF? Null header hash = unknown = ok. */
export function hashMatches(headerSha: string | null, pdfSha: string): boolean {
  if (!headerSha) return true;
  const a = headerSha.toLowerCase();
  const b = pdfSha.toLowerCase();
  return b.startsWith(a) || a.startsWith(b);
}

/** Notes -> storable record (blank notes dropped). */
export function notesToRecord(notes: PageNotes): Record<number, string> {
  const r: Record<number, string> = {};
  for (const [p, t] of notes) if (!isBlank(t)) r[p] = t;
  return r;
}

export function recordToNotes(r: Record<number, string> | undefined): PageNotes {
  const m: PageNotes = new Map();
  for (const [p, t] of Object.entries(r ?? {})) m.set(Number(p), t);
  return m;
}

/** Reviewer name from the settings JSON string (`reviewerName`), or null. */
export function reviewerFromSettings(json: string | null): string | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json)?.reviewerName;
    return typeof v === "string" && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/** What the notes pane's Delete button removes: the shown page, every page, or every page and the overall comment. */
export type DeleteNotesScope = "page" | "pages" | "everything";

/**
 * Notes without the deleted entries (a new Map; the input is not changed). `overallKey` is OVERALL_NOTE: kept unless
 * the scope is "everything". Out-of-range pages count as pages.
 */
export function deleteNotes(m: ReadonlyMap<number, string>, scope: DeleteNotesScope, page: number, overallKey: number): Map<number, string> {
  if (scope === "page") {
    const next = new Map(m);
    next.delete(page);
    return next;
  }
  const next = new Map<number, string>();
  if (scope === "pages" && m.has(overallKey)) next.set(overallKey, m.get(overallKey)!);
  return next;
}
