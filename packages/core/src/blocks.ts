// Note block grammar (§4.3), quote formatting & insertion (§4.5), ids, slugs (§4.7). OWNER: core-format agent.
import type { FenceBlock, NoteComment, NoteStructure, QuoteBlock, QuoteHead } from "./types";

export const QUOTE_HEAD_RE =
  /^(line \d+(-\d+)?|area \d+,\d+,\d+,\d+)( · (line \d+(-\d+)?|area \d+,\d+,\d+,\d+|src \S+:\d+(-\d+)?|[a-z]+ \S+))*$/;

/** Separator between quote head fields (§4.3) and header/history fields (§4.2). */
export const FIELD_SEP = " · ";

// ---------------------------------------------------------------------------
// Line helpers

/** Split text into lines, normalizing CRLF/CR to LF. "a\n" -> ["a", ""]. */
export function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** CommonMark blank line: only spaces/tabs. */
export function isBlankLine(line: string): boolean {
  return /^[ \t]*$/.test(line);
}

/** Remove leading and trailing blank lines (in place copy). */
export function trimBlankLines(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && isBlankLine(lines[a])) a++;
  while (b > a && isBlankLine(lines[b - 1])) b--;
  return lines.slice(a, b);
}

// ---------------------------------------------------------------------------
// CommonMark fenced code blocks (§4.2 "펜스 판정")

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** Parse an opening fence line, or null. Backtick fences may not have backticks in the info string. */
export function matchFenceOpen(
  line: string,
): { indent: number; char: "`" | "~"; length: number; info: string } | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const char = m[2][0] as "`" | "~";
  const rest = m[3];
  if (char === "`" && rest.includes("`")) return null;
  return { indent: m[1].length, char, length: m[2].length, info: rest.trim() };
}

/** True when `line` closes a fence opened with `char` x `length` (same char, >= length, no info string). */
export function isFenceClose(line: string, char: "`" | "~", length: number): boolean {
  const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
  return !!m && m[1][0] === char && m[1].length >= length;
}

/**
 * Scan top-level fenced code blocks in `lines` (CommonMark rules, container blocks ignored).
 * An unclosed fence runs to the end and has closeLine = null.
 */
export function scanFences(lines: string[]): FenceBlock[] {
  const out: FenceBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const open = matchFenceOpen(lines[i]);
    if (!open) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !isFenceClose(lines[j], open.char, open.length)) j++;
    const closed = j < lines.length;
    const contentLines = lines.slice(i + 1, closed ? j : lines.length).map((l) => stripIndent(l, open.indent));
    out.push({
      openLine: i,
      closeLine: closed ? j : null,
      char: open.char,
      length: open.length,
      info: open.info,
      content: contentLines.join("\n"),
    });
    i = closed ? j + 1 : lines.length;
  }
  return out;
}

/** CommonMark: content lines lose up to the opening fence's indentation in leading spaces. */
function stripIndent(line: string, n: number): string {
  let k = 0;
  while (k < n && line[k] === " ") k++;
  return line.slice(k);
}

/** Per-line flag: true when the line is part of a fenced code block (opening, content or closing line). */
export function fenceMask(lines: string[], fences: FenceBlock[] = scanFences(lines)): boolean[] {
  const mask = new Array<boolean>(lines.length).fill(false);
  for (const f of fences) {
    const end = f.closeLine ?? lines.length - 1;
    for (let k = f.openLine; k <= end; k++) mask[k] = true;
  }
  return mask;
}

/** The fence that is still open at the end of `lines`, or null. */
export function unclosedFence(lines: string[]): FenceBlock | null {
  const fences = scanFences(lines);
  const last = fences[fences.length - 1];
  return last && last.closeLine === null ? last : null;
}

/** True when the note has a fence that is never closed (would swallow later page boundaries, §4.2). */
export function hasUnclosedFence(note: string): boolean {
  return unclosedFence(splitLines(note)) !== null;
}

// ---------------------------------------------------------------------------
// Quote head line (§4.3)

/** Parse a quote head line. Trailing whitespace is tolerated (hand-edited notes); otherwise QUOTE_HEAD_RE. */
export function parseQuoteHead(line: string): QuoteHead | null {
  const s = line.replace(/[ \t]+$/, "");
  if (!QUOTE_HEAD_RE.test(s)) return null;
  const fields = s.split(FIELD_SEP);
  const head: QuoteHead = { raw: line, fields };
  for (const f of fields) {
    let m: RegExpExecArray | null;
    if (!head.line && (m = /^line (\d+)(?:-(\d+))?$/.exec(f))) {
      const start = Number(m[1]);
      head.line = { start, end: m[2] !== undefined ? Number(m[2]) : start };
    } else if (!head.area && (m = /^area (\d+),(\d+),(\d+),(\d+)$/.exec(f))) {
      head.area = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    } else if (!head.src && (m = /^src (\S+):(\d+)(?:-(\d+))?$/.exec(f))) {
      const start = Number(m[2]);
      head.src = { path: m[1], start, end: m[3] !== undefined ? Number(m[3]) : start };
    }
  }
  return head;
}

// ---------------------------------------------------------------------------
// Note structure (§4.3)

/** Parse a page note into fences, quote blocks, page comment and comments. Line indices are 0-based. */
export function parseNote(note: string): NoteStructure {
  const lines = splitLines(note);
  const fences = scanFences(lines);
  const quotes: QuoteBlock[] = [];

  for (let k = 0; k < fences.length; k++) {
    const f = fences[k];
    if (f.openLine === 0) continue;
    const head = parseQuoteHead(lines[f.openLine - 1]);
    if (!head) continue;
    const q: QuoteBlock = { headLine: f.openLine - 1, head, fence: f, endLine: f.closeLine ?? lines.length - 1 };
    const next = fences[k + 1];
    if (f.closeLine !== null && next && next.openLine === f.closeLine + 1 && next.info.split(/\s+/)[0] === "latex") {
      q.latex = next;
      q.endLine = next.closeLine ?? lines.length - 1;
      k++; // the latex fence is part of this quote block
    }
    quotes.push(q);
  }

  const textOf = (a: number, b: number) => trimBlankLines(lines.slice(a, b)).join("\n");
  const comments: NoteComment[] = quotes.map((q, idx) => {
    const nextStart = idx + 1 < quotes.length ? quotes[idx + 1].headLine : lines.length;
    return { quote: q, body: textOf(q.endLine + 1, nextStart), startLine: q.headLine, endLine: nextStart - 1 };
  });

  return {
    lines,
    fences,
    quotes,
    pageComment: textOf(0, quotes.length ? quotes[0].headLine : lines.length),
    comments,
    hasUnclosedFence: fences.length > 0 && fences[fences.length - 1].closeLine === null,
  };
}

// ---------------------------------------------------------------------------
// Quote formatting & insertion (§4.5)

export interface QuoteBlockInput {
  lines?: { start: number; end: number };
  area?: [number, number, number, number];
  src?: { path: string; start: number; end: number };
  text: string;
  /** Optional latex source fence content (§10.3). */
  latex?: string;
}

/** Backtick fence long enough to wrap `text`: longest backtick run + 1, minimum 3 (§4.5). */
export function fenceFor(text: string): string {
  let max = 0;
  for (const m of text.matchAll(/`+/g)) max = Math.max(max, m[0].length);
  return "`".repeat(Math.max(3, max + 1));
}

function rangeStr(start: number, end: number): string {
  return end > start ? `${start}-${end}` : `${start}`;
}

/** Quote head line, e.g. "line 12-18 · area 10,40,90,60 · src ch07.tex:140-147". */
export function formatQuoteHead(q: Omit<QuoteBlockInput, "text" | "latex">): string {
  const fields: string[] = [];
  if (q.lines) fields.push(`line ${rangeStr(q.lines.start, q.lines.end)}`);
  if (q.area) fields.push(`area ${q.area.join(",")}`);
  if (!fields.length) throw new Error("quote head needs `lines` or `area`");
  if (q.src) fields.push(`src ${q.src.path}:${rangeStr(q.src.start, q.src.end)}`);
  return fields.join(FIELD_SEP);
}

function fenced(content: string, info = ""): string {
  const body = content.replace(/\r\n?/g, "\n");
  const fence = fenceFor(body);
  return body === "" ? `${fence}${info}\n${fence}\n` : `${fence}${info}\n${body}\n${fence}\n`;
}

/**
 * Build the quote block text: head line + fence (+ latex fence) + trailing blank line (§4.5).
 * Always ends with "\n\n" (closing fence line, then an empty line where the cursor goes).
 * Empty text gives an empty fence ("```\n```").
 */
export function formatQuoteBlock(q: QuoteBlockInput): string {
  let s = formatQuoteHead(q) + "\n" + fenced(q.text);
  if (q.latex !== undefined) s += fenced(q.latex, "latex");
  return s + "\n";
}

/**
 * Where to insert a quote into `note` given an editor cursor offset (or null = no cursor) (§4.5).
 * Returns the string offset and the full text to insert (with leading newline(s) ensuring one blank line before),
 * plus the cursor offset (relative to note after insertion) to place after insertion.
 *
 * Rules: insert at the line boundary after the block containing the cursor (a quote block per §4.3, a fence,
 * or a blank-line separated paragraph). Cursor inside a fence -> after that fence (after the whole quote block
 * if the fence belongs to one). Cursor on a blank line -> right after that line. No cursor -> end of note.
 * `block` is expected to come from formatQuoteBlock (ends with "\n\n"); cursorAfter is on its trailing blank line.
 */
export function planQuoteInsertion(
  note: string,
  cursor: number | null,
  block: string,
): { offset: number; insert: string; cursorAfter: number } {
  const lines = note.split("\n");
  const starts: number[] = [];
  let pos = 0;
  for (const l of lines) {
    starts.push(pos);
    pos += l.length + 1;
  }

  // k = index of the line before which the block is inserted (lines.length = after the last line).
  let k = lines.length;
  if (cursor !== null) {
    const c = Math.max(0, Math.min(cursor, note.length));
    let L = 0;
    while (L + 1 < lines.length && starts[L + 1] <= c) L++;
    k = blockEndAfter(note, lines, L);
  }
  // A trailing "" element (note ends with \n, or empty note) is the start of an empty last line: insert there.
  if (k === lines.length && lines[lines.length - 1] === "") k = lines.length - 1;

  let offset: number;
  let prefix = "";
  if (k < lines.length) {
    offset = starts[k];
    if (k > 0 && !isBlankLine(lines[k - 1])) prefix = "\n";
  } else {
    // End of a note whose last line is not terminated: end that line, then ensure a blank line.
    offset = note.length;
    prefix = isBlankLine(lines[lines.length - 1]) ? "\n" : "\n\n";
  }
  const insert = prefix + block;
  const cursorAfter = offset + insert.length - (block.endsWith("\n\n") ? 1 : 0);
  return { offset, insert, cursorAfter };
}

/** Line index right after the block that contains line L (see planQuoteInsertion). */
function blockEndAfter(note: string, lines: string[], L: number): number {
  const st = parseNote(note);
  for (const q of st.quotes) {
    if (L >= q.headLine && L <= q.endLine) return q.endLine + 1;
  }
  for (const f of st.fences) {
    const end = f.closeLine ?? lines.length - 1;
    if (L >= f.openLine && L <= end) return end + 1;
  }
  if (isBlankLine(lines[L])) return L + 1;
  // Paragraph: runs until a blank line, a fence opening or a quote head line.
  const quoteHeads = new Set(st.quotes.map((q) => q.headLine));
  const fenceOpens = new Set(st.fences.map((f) => f.openLine));
  let j = L + 1;
  while (j < lines.length && !isBlankLine(lines[j]) && !fenceOpens.has(j) && !quoteHeads.has(j)) j++;
  return j;
}

// ---------------------------------------------------------------------------
// Slugs, file names, comment ids (§4.3, §4.7)

/** Reviewer slug (§4.7): keep letters/digits (any script) and '-', spaces and '.' -> '-'. */
export function slugify(name: string): string {
  return name
    .normalize("NFC")
    .replace(/[\s.]+/gu, "-")
    .replace(/[^\p{L}\p{M}\p{N}-]+/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `<pdfname>.review.<slug>.md` or `<pdfname>.review.md` (§4.7). pdfName may include ".pdf". */
export function reviewFileName(pdfFileName: string, reviewer: string | null): string {
  const base = pdfFileName.replace(/\.pdf$/i, "");
  const slug = reviewer ? slugify(reviewer) : "";
  return slug ? `${base}.review.${slug}.md` : `${base}.review.md`;
}

/** Comment id `<slug>-p<page>-l<start>-<sha6>` / `-page` / `-a<x0>-<y0>-<sha6>` (§4.3). sha256Hex6 computed by caller-supplied hasher. */
export function commentId(opts: {
  firstHistoryName: string | null;
  page: number;
  kind: "line" | "page" | "area";
  lineStart?: number;
  area?: [number, number, number, number];
  quoteSha6?: string;
}): string {
  const slug = (opts.firstHistoryName && slugify(opts.firstHistoryName)) || "anon";
  const base = `${slug}-p${opts.page}`;
  if (opts.kind === "page") return `${base}-page`;
  const sha6 = (opts.quoteSha6 ?? "").slice(0, 6).toLowerCase();
  if (sha6.length !== 6) throw new Error("commentId: quoteSha6 (6 hex chars) required for quote comments");
  if (opts.kind === "area") {
    if (!opts.area) throw new Error("commentId: area required");
    return `${base}-a${opts.area[0]}-${opts.area[1]}-${sha6}`;
  }
  if (opts.lineStart === undefined) throw new Error("commentId: lineStart required");
  return `${base}-l${opts.lineStart}-${sha6}`;
}
