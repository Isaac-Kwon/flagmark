// Review file format: parse / export (§4.1, §4.2). OWNER: core-format agent.
import { FIELD_SEP, fenceMask, isBlankLine, matchFenceOpen, scanFences, splitLines, trimBlankLines, unclosedFence } from "./blocks";
import type { ExportInput, ExportResult, HistoryEntry, PageNotes, ParsedReview } from "./types";
import { LINE_ALGO, OVERALL_NOTE } from "./types";

export const HISTORY_HEADING = "## Export history";
export const ANONYMOUS = "(anonymous)";

// Line predicates shared by the parser and the exporter's escaping, so both agree byte-for-byte.
// Trailing spaces/tabs are tolerated for hand-edited files.

/** A `---` line (page boundary / footer separator candidate). */
export function isRuleLine(line: string): boolean {
  return /^---[ \t]*$/.test(line);
}

/** `[Np]` page marker line -> page number, or null (§4.2: ^\[(\d+)p\]$). */
export function matchPageMarker(line: string): number | null {
  const m = /^\[(\d+)p\][ \t]*$/.exec(line);
  return m ? Number(m[1]) : null;
}

/** The exported header line `# review: …` (§4.2). */
export function isReviewTitle(line: string): boolean {
  return /^# review:/.test(line);
}

export function isHistoryHeading(line: string): boolean {
  return /^## Export history[ \t]*$/.test(line);
}

/** Setext heading underline (`---`, `===`, with ≤3 indent). */
function isSetextUnderline(line: string): boolean {
  return /^ {0,3}(-+|=+)[ \t]*$/.test(line);
}

/**
 * The `[Np]` marker line is a paragraph that continues into the note's first lines until a blank line or a
 * fence. If a setext underline appears in that run, the marker would become part of a heading, so the exporter
 * puts a blank line after `[Np]` (conservative: other interrupting blocks are not considered).
 * Deterministic on the note lines, so the round trip stays exact (the parser trims that blank line again).
 */
function needsMarkerSeparation(lines: string[]): boolean {
  for (const l of lines) {
    if (isBlankLine(l) || matchFenceOpen(l)) return false;
    if (isSetextUnderline(l)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Time

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Format a Date as ISO 8601 minute precision with offset (e.g. 2026-12-01T14:03+09:00). */
export function formatLocalIsoMinute(d: Date, tzOffsetMinutes: number): string {
  const t = new Date(d.getTime() + tzOffsetMinutes * 60000);
  const sign = tzOffsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(tzOffsetMinutes);
  return (
    `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}` +
    `T${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

/** Parse "YYYY-MM-DDTHH:MM[:SS[.fff]](Z|±HH:MM)" to epoch ms, or null. */
export function parseIsoTime(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))$/.exec(s.trim());
  if (!m) return null;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
  const off = m[7] === "Z" ? 0 : (m[8] === "-" ? -1 : 1) * (+m[9] * 60 + +m[10]);
  return utc - off * 60000;
}

/** Local calendar date "YYYY-MM-DD" of an instant at the given offset. */
function localDate(ms: number, tzOffsetMinutes: number): string {
  return formatLocalIsoMinute(new Date(ms), tzOffsetMinutes).slice(0, 10);
}

// ---------------------------------------------------------------------------
// History

/** Canonical history line `- <time> · <name or (anonymous)> · sha256:<8hex>`. */
export function formatHistoryEntry(e: HistoryEntry): string {
  return `- ${e.time}${FIELD_SEP}${e.name ?? ANONYMOUS}${FIELD_SEP}sha256:${e.hash8}`;
}

/** Parse one history line (lenient), keeping `raw`. Returns null for lines that are not entries. */
export function parseHistoryLine(line: string): HistoryEntry | null {
  const m = /^\s{0,3}[-*+]\s+(\S+)\s+·\s+(.*?)\s+·\s+sha256:([0-9a-fA-F]+)\s*$/.exec(line);
  if (!m) return null;
  const name = m[2].trim();
  return {
    time: m[1],
    name: name === "" || name === ANONYMOUS ? null : name,
    hash8: m[3].slice(0, 8).toLowerCase(),
    raw: line,
  };
}

function normName(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  return n === "" ? null : n;
}

/** Append (or update-in-place per §4.2 dedupe rule) the history entry for this export. Does not mutate input. */
export function appendHistory(
  history: HistoryEntry[],
  entry: { name: string | null; hash8: string; now: Date; tzOffsetMinutes: number },
): HistoryEntry[] {
  const name = normName(entry.name);
  const hash8 = entry.hash8.slice(0, 8).toLowerCase();
  const time = formatLocalIsoMinute(entry.now, entry.tzOffsetMinutes);
  const fresh: HistoryEntry = { time, name, hash8 };
  const last = history[history.length - 1];
  if (last && normName(last.name) === name && last.hash8.toLowerCase() === hash8) {
    const lastMs = parseIsoTime(last.time);
    const today = localDate(entry.now.getTime(), entry.tzOffsetMinutes);
    if (lastMs !== null && localDate(lastMs, entry.tzOffsetMinutes) === today) {
      return [...history.slice(0, -1), fresh];
    }
  }
  return [...history, fresh];
}

/** Distinct exporter names in first-appearance order, excluding anonymous (§4.2 header author list). */
export function authorsFromHistory(history: HistoryEntry[]): string[] {
  const out: string[] = [];
  for (const e of history) {
    const n = normName(e.name);
    if (n !== null && !out.includes(n)) out.push(n);
  }
  return out;
}

/** First exporter name in history (comment id slug source, §4.3), or null. */
export function firstHistoryName(history: HistoryEntry[]): string | null {
  return authorsFromHistory(history)[0] ?? null;
}

// ---------------------------------------------------------------------------
// Parse

/** Parse a review .md file (§4.2 import). Lenient: CRLF, BOM, out-of-order and duplicate pages are accepted. */
export function parseReview(text: string): ParsedReview {
  const lines = splitLines(text.replace(/^﻿/, ""));
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const inFence = fenceMask(lines);

  const headerLines: string[] = [];
  const chunks = new Map<number, string[]>();
  const history: HistoryEntry[] = [];

  let page: number | null = null; // null = header
  let cur: string[] = headerLines;
  const flush = () => {
    if (page === null) return;
    const note = trimBlankLines(cur).join("\n");
    if (note === "") return;
    const list = chunks.get(page) ?? [];
    list.push(note);
    chunks.set(page, list);
  };

  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!inFence[i] && isRuleLine(line) && i + 1 < lines.length) {
      const p = matchPageMarker(lines[i + 1]);
      if (p !== null) {
        flush();
        page = p;
        cur = [];
        i++;
        continue;
      }
      if (isHistoryHeading(lines[i + 1])) {
        flush();
        page = null;
        for (let k = i + 2; k < lines.length; k++) {
          const e = parseHistoryLine(lines[k]);
          if (e) history.push(e);
        }
        break;
      }
    }
    cur.push(line);
  }
  if (i >= lines.length) flush();

  // The header line is the first non-blank line when it is a `# review:` heading; the other header lines are the
  // overall comment. Without that line (hand-made files) the whole header is the overall comment and the tokens
  // are searched in all of it, as before.
  const titleIdx = headerLines.findIndex((l) => !isBlankLine(l));
  const hasTitle = titleIdx >= 0 && isReviewTitle(headerLines[titleIdx]);
  const tokenSrc = hasTitle ? headerLines[titleIdx] : headerLines.join("\n");
  const overallParts = [trimBlankLines(hasTitle ? headerLines.slice(titleIdx + 1) : headerLines).join("\n")];
  // A hand-written `[0p]` block is the overall comment too (page numbers start at 1).
  overallParts.push(...(chunks.get(OVERALL_NOTE) ?? []));
  chunks.delete(OVERALL_NOTE);

  const pages: PageNotes = new Map();
  for (const p of [...chunks.keys()].sort((a, b) => a - b)) pages.set(p, chunks.get(p)!.join("\n\n"));

  const sha = /sha256:([0-9a-fA-F]+)/.exec(tokenSrc);
  const algo = /lineAlgo:\s*(\d+)/.exec(tokenSrc);
  return {
    headerLines,
    sha256: sha ? sha[1].toLowerCase() : null,
    lineAlgo: algo ? Number(algo[1]) : null,
    pages,
    overall: overallParts.filter((x) => x !== "").join("\n\n"),
    history,
  };
}

// ---------------------------------------------------------------------------
// Export

/**
 * Normalize one page note for export (§4.2): drop leading/trailing blank lines, close an unclosed fence,
 * and insert a blank line after a `---` (outside fences) that is followed by `[Np]` or `## Export history`.
 * Additionally, if a setext underline (`---`, `===`) would turn the `[Np]` marker line into a heading, a blank line
 * is put in front of the note (see needsMarkerSeparation). Returns the note lines ([] for an empty note).
 * The result is a fixed point: normalizing a parsed, exported note again yields the same lines.
 */
export function normalizeNoteLines(note: string): string[] {
  const lines = trimBlankLines(splitLines(note));
  if (!lines.length) return lines;
  const open = unclosedFence(lines);
  if (open) lines.push(open.char.repeat(open.length));

  const inFence = fenceMask(lines, scanFences(lines));
  const out: string[] = [];
  if (needsMarkerSeparation(lines)) out.push("");
  for (let k = 0; k < lines.length; k++) {
    out.push(lines[k]);
    const next = lines[k + 1];
    if (
      next !== undefined &&
      !inFence[k] &&
      isRuleLine(lines[k]) &&
      (matchPageMarker(next) !== null || isHistoryHeading(next))
    ) {
      out.push("");
    }
  }
  return out;
}

/** Normalized note text as it will appear in the exported file (without the page marker). */
export function normalizeNoteForExport(note: string): string {
  return normalizeNoteLines(note).join("\n");
}

/**
 * The overall comment as exported (§4.2): normalized like a page note, without the blank line a page note may get
 * in front (the header line is an ATX heading, so a setext underline cannot reach it). [] when blank.
 */
export function normalizeOverallLines(note: string): string[] {
  const lines = normalizeNoteLines(note);
  let a = 0;
  while (a < lines.length && isBlankLine(lines[a])) a++;
  return lines.slice(a);
}

/** Header line `# review: <pdf> · <authors> · sha256:<8> · lineAlgo:<n>` (§4.2). */
export function formatHeader(pdfFileName: string, authors: string[], hash8: string, lineAlgo = LINE_ALGO): string {
  const fields = [`# review: ${pdfFileName}`];
  if (authors.length) fields.push(authors.join(", "));
  fields.push(`sha256:${hash8}`, `lineAlgo:${lineAlgo}`);
  return fields.join(FIELD_SEP);
}

/** Export the review (§4.1/§4.2). Copy and save both count as exports (history entry appended/updated). */
export function exportReview(input: ExportInput): ExportResult {
  const tz = input.tzOffsetMinutes ?? -input.now.getTimezoneOffset();
  const hash8 = input.pdfSha256.slice(0, 8).toLowerCase();
  const history = appendHistory(input.history, { name: input.exporter, hash8, now: input.now, tzOffsetMinutes: tz });

  const out: string[] = [formatHeader(input.pdfFileName, authorsFromHistory(history), hash8)];
  // Overall comment: a blank line after the header, the comment, and the blank line every block ends with (§4.1).
  const overall = normalizeOverallLines(input.notes.get(OVERALL_NOTE) ?? "");
  if (overall.some((l) => !isBlankLine(l))) out.push("", ...overall, "");
  const pages = [...input.notes.keys()].filter((p) => p >= 1).sort((a, b) => a - b);
  for (const p of pages) {
    const lines = normalizeNoteLines(input.notes.get(p) ?? "");
    if (!lines.some((l) => !isBlankLine(l))) continue;
    out.push("---", `[${p}p]`, ...lines, "");
  }
  out.push("---", HISTORY_HEADING);
  for (const e of history) out.push(e.raw ?? formatHistoryEntry(e));
  return { text: out.join("\n") + "\n", history };
}
