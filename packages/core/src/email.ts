// Email version of a review: plain text for pasting into an email to the author, as reviewers usually write
// it ("p. 3, l. 12: "..." -> comment"). Unlike the review file (§4.1) this is not a round-trippable contract:
// no header, no history, no fences, and line numbers are the ones PRINTED in the PDF (LaTeX `lineno`), which
// the author can see, never the app's own §4.4 numbers. Without printed numbers the quote alone locates the
// comment.
import { isBlankLine, parseNote, splitLines, trimBlankLines } from "./blocks";
import { computeItemBoxes, isCjk, isTextItem } from "./lines";
import type { AnyTextItem, LineRange, PageLines, PageNotes, QuoteHead, ViewportLike } from "./types";

// ---------------------------------------------------------------------------
// Printed line numbers (LaTeX lineno)
//
// Positions are baselines in viewport coords at scale 1 (y down). Labels are matched to text by baseline y, not
// by §4.4 line: in two-column layouts the columns' baselines need not line up, so one §4.4 line can mix them.

/** One printed line number found in the margin. */
export interface PrintedLineLabel {
  value: number;
  /** Baseline y. */
  y: number;
}

/** A vertical strip of printed line numbers (one per text column; two in a two-column layout). */
export interface PrintedLineColumn {
  /** Sorted top to bottom (values strictly increasing). */
  labels: PrintedLineLabel[];
  x0: number;
  x1: number;
}

export interface PrintedLines {
  columns: PrintedLineColumn[];
  /** Page width (viewport, scale 1), used to tell which text column a position belongs to. */
  width: number;
}

const NUMBER_RE = /^\s*(\d{1,5})\s*$/;
const MIN_LABELS = 4;
const MIN_SPAN = 0.25; // of the page height

/** Upright (unrotated, unskewed) text item; its box bottom (y1) is its baseline. */
function upright(item: AnyTextItem): boolean {
  if (!isTextItem(item)) return false;
  const [, b, c] = item.transform;
  return Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6;
}

/**
 * Find printed line numbers (LaTeX `lineno` and similar) on one page.
 *
 * Candidates are upright text items that are a bare integer. They are grouped into vertical strips by
 * overlapping x ranges (lineno right-aligns numbers in the left margin and left-aligns them in the right margin,
 * so a strip's items always overlap in x). A strip counts as line numbering when
 * - it has at least 4 numbers spanning at least a quarter of the page height,
 * - values strictly increase top to bottom,
 * - consecutive values differ by a common step (1, or the `\modulolinenumbers` interval) at least 70% of the time,
 * - no other (non-number) text sits inside the strip between its first and last number.
 * Returns null when the page has no such strip (or a rotated page, where baselines are not horizontal).
 */
export function detectPrintedLines(items: AnyTextItem[], viewport: ViewportLike): PrintedLines | null {
  const vt = viewport.transform;
  if (Math.abs(vt[1]) > 1e-6 || Math.abs(vt[2]) > 1e-6) return null; // rotated page
  type Cand = { value: number; x0: number; x1: number; y: number };
  const cands: Cand[] = [];
  const others: { x0: number; x1: number; y: number }[] = [];
  for (const b of computeItemBoxes(items, viewport)) {
    if (b.ws) continue;
    const item = items[b.index];
    if (!isTextItem(item)) continue;
    const m = NUMBER_RE.exec(item.str);
    if (m && upright(item)) cands.push({ value: Number(m[1]), x0: b.x0, x1: b.x1, y: b.y1 });
    else others.push({ x0: b.x0, x1: b.x1, y: (b.y0 + b.y1) / 2 });
  }
  if (cands.length < MIN_LABELS) return null;

  // Interval-merge in x.
  cands.sort((a, b) => a.x0 - b.x0);
  const groups: Cand[][] = [];
  let gx1 = -Infinity;
  for (const c of cands) {
    if (groups.length && c.x0 <= gx1) {
      groups[groups.length - 1].push(c);
      gx1 = Math.max(gx1, c.x1);
    } else {
      groups.push([c]);
      gx1 = c.x1;
    }
  }

  const columns: PrintedLineColumn[] = [];
  for (const g of groups) {
    g.sort((a, b) => a.y - b.y);
    // A page number in the header / footer can fall into a gutter strip: drop out-of-sequence ends.
    while (g.length >= 2 && g[g.length - 1].value <= g[g.length - 2].value) g.pop();
    while (g.length >= 2 && g[0].value >= g[1].value) g.shift();
    if (g.length < MIN_LABELS) continue;
    if (g[g.length - 1].y - g[0].y < MIN_SPAN * viewport.height) continue;
    const diffs: number[] = [];
    for (let k = 1; k < g.length; k++) diffs.push(g[k].value - g[k - 1].value);
    if (diffs.some((d) => d <= 0)) continue;
    const step = Math.min(...diffs);
    if (diffs.some((d) => d % step !== 0)) continue;
    if (diffs.filter((d) => d === step).length < 0.7 * diffs.length) continue;
    const x0 = Math.min(...g.map((c) => c.x0));
    const x1 = Math.max(...g.map((c) => c.x1));
    const top = g[0].y;
    const bottom = g[g.length - 1].y;
    if (others.some((o) => o.x1 > x0 && o.x0 < x1 && o.y > top && o.y < bottom)) continue;
    columns.push({ labels: g.map(({ value, y }) => ({ value, y })), x0, x1 });
  }
  if (!columns.length) return null;
  columns.sort((a, b) => a.x0 - b.x0);
  return { columns, width: viewport.width };
}

/**
 * Printed line number at baseline `y`, horizontal position `x` (viewport, scale 1).
 *
 * With several strips (two-column layouts) the page is split into equal vertical bands, one per strip, and the
 * band containing `x` picks the strip; this works both for numbers in the outer margins and in the gutter. When
 * `x` is unknown and there is more than one strip the result is null (ambiguous).
 * Between two labels the number is interpolated by y (exact for `\modulolinenumbers`); above the first or below
 * the last label it is extrapolated by the strip's average spacing, at most one step.
 */
export function printedLineAt(pl: PrintedLines, y: number, x: number | null): number | null {
  const n = pl.columns.length;
  let col: PrintedLineColumn;
  if (n === 1) col = pl.columns[0];
  else if (x === null) return null;
  else col = pl.columns[Math.max(0, Math.min(n - 1, Math.floor((x / pl.width) * n)))];

  const labels = col.labels;
  let a: PrintedLineLabel | undefined;
  let b: PrintedLineLabel | undefined;
  for (const l of labels) {
    if (l.y <= y) a = l;
    else if (!b) b = l;
  }
  if (a && b) return Math.round(a.value + ((y - a.y) / (b.y - a.y)) * (b.value - a.value));
  const first = labels[0];
  const last = labels[labels.length - 1];
  const perNumber = (last.y - first.y) / (last.value - first.value);
  const ref = a ?? b!;
  const v = Math.round(ref.value + (y - ref.y) / perNumber);
  let step = Infinity;
  for (let k = 1; k < labels.length; k++) step = Math.min(step, labels[k].value - labels[k - 1].value);
  if (Math.abs(v - ref.value) > step || v < 1) return null;
  return v;
}

/**
 * Baseline y and start x of `text` on §4.4 line `lineNumber`, found by searching the line text. Falls back to the
 * line's reference baseline (x unknown) when the text is not found there.
 */
export function quoteAnchor(
  items: AnyTextItem[],
  viewport: ViewportLike,
  pageLines: PageLines,
  lineNumber: number,
  text: string,
): { x: number | null; y: number } | null {
  const line = pageLines.lines[lineNumber - 1];
  if (!line) return null;
  const needle = text.trim().normalize("NFC");
  const hay = line.text.normalize("NFC");
  let off = needle ? hay.indexOf(needle) : -1;
  if (off < 0 && needle.length > 12) off = hay.indexOf(needle.slice(0, 12));
  if (off < 0) return { x: null, y: line.y };
  let k = 0;
  for (let j = 0; j < line.items.length; j++) if (line.itemOffsets[j] <= off) k = j;
  const idx = line.items[k];
  const box = computeItemBoxes(items, viewport).find((b) => b.index === idx);
  if (!box || !upright(items[idx])) return { x: box ? box.x0 : null, y: line.y };
  return { x: box.x0, y: box.y1 };
}

/**
 * Printed line range for a quote, from its §4.4 range and text (the first / last quote lines are searched on the
 * first / last lines to get their column and baseline). Null when either end has no printed number.
 */
export function printedRangeForQuote(
  items: AnyTextItem[],
  viewport: ViewportLike,
  pageLines: PageLines,
  pl: PrintedLines,
  range: LineRange,
  quoteText: string,
): LineRange | null {
  const q = splitLines(quoteText).filter((l) => l.trim() !== "");
  const a = quoteAnchor(items, viewport, pageLines, range.start, q[0] ?? "");
  const b = quoteAnchor(items, viewport, pageLines, range.end, q[q.length - 1] ?? "");
  if (!a || !b) return null;
  const start = printedLineAt(pl, a.y, a.x);
  const end = printedLineAt(pl, b.y, b.x ?? a.x);
  if (start === null || end === null) return null;
  return { start, end: Math.max(start, end) };
}

// ---------------------------------------------------------------------------
// Email text

export interface EmailOptions {
  /** Printed line range for a quote on `page` (null = none, quote only). */
  printedLines?: (page: number, head: QuoteHead, quoteText: string) => LineRange | null;
  /**
   * Show the printed line numbers in the locations (default true). When false they are still used to drop margin
   * numbers that a selection across lines picked up from the text (see stripPrintedNumbers).
   */
  showPrintedLines?: boolean;
  /** Shorten quotes longer than this many characters to "start … end" (0 = never). Default 160. */
  maxQuoteLength?: number;
}

const HANGUL_RE = /[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-퟿]/;

/** Join quote lines into one line of running text (hyphenated line breaks are rejoined). */
export function flattenQuote(text: string): string {
  const lines = splitLines(text)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  let out = "";
  for (const l of lines) {
    if (!out) {
      out = l;
      continue;
    }
    const prev = out[out.length - 1];
    const next = l[0];
    if (/[a-z]-$/.test(out.slice(-2)) && /^[a-z]/.test(l)) {
      out = out.slice(0, -1) + l; // "con-" + "trol"
    } else if (isCjk(prev) && isCjk(next) && !HANGUL_RE.test(prev) && !HANGUL_RE.test(next)) {
      out += l; // Chinese / Japanese: no spaces between words
    } else {
      out += " " + l;
    }
  }
  return out.replace(/\s+/g, " ");
}

/** "start … end" cut at word boundaries when `text` is longer than `max` characters. */
export function shortenQuote(text: string, max: number): string {
  const chars = Array.from(text);
  if (!(max > 0) || chars.length <= max) return text;
  const keep = Math.max(8, Math.floor((max - 3) / 2));
  let head = chars.slice(0, keep).join("");
  let tail = chars.slice(chars.length - keep).join("");
  const hs = head.lastIndexOf(" ");
  if (hs > keep * 0.6) head = head.slice(0, hs);
  const ts = tail.indexOf(" ");
  if (ts >= 0 && ts < keep * 0.4) tail = tail.slice(ts + 1);
  return `${head.trimEnd()} … ${tail.trimStart()}`;
}

/**
 * A selection across lines of a lineno PDF also selects the margin numbers in between (they come before each
 * line's text in the text layer), so quote lines can start with "10 ". Drop such a leading number when it lies in
 * the quote's printed range.
 */
export function stripPrintedNumbers(text: string, printed: LineRange): string {
  return splitLines(text)
    .map((l) =>
      l.replace(/^\s*(\d{1,5})\s+(?=\S)/, (m, n: string) => (Number(n) >= printed.start && Number(n) <= printed.end ? "" : m)),
    )
    .join("\n");
}

function linesLabel(r: LineRange): string {
  return r.end > r.start ? `ll. ${r.start}–${r.end}` : `l. ${r.start}`;
}

function areaLabel(area: [number, number, number, number]): string {
  const cy = (area[1] + area[3]) / 2;
  const cx = (area[0] + area[2]) / 2;
  const v = cy < 34 ? "top" : cy > 66 ? "bottom" : "middle";
  const h = cx < 34 ? " left" : cx > 66 ? " right" : "";
  return v === "middle" && !h ? "middle" : `${v}${h}`;
}

/** Indent every non-blank line of `text` (blank lines stay empty). */
function indent(lines: string[], pad: string): string[] {
  return lines.map((l) => (isBlankLine(l) ? "" : pad + l));
}

/**
 * The whole review as plain text for an email (pages ascending, notes in order):
 *
 *     1. p. 3, l. 12: "quoted text"
 *        comment
 *
 *     2. p. 3: page comment (text before the first quote)
 *
 * Location is the physical PDF page (1-based), the printed line number(s) when `printedLines` returns one, and
 * the quote flattened to one line. Comment bodies are kept as written. Fixed English labels (`p.`, `l.`, `ll.`),
 * independent of the UI language, like the review file. Ends with a single LF; "" when there are no notes.
 */
export function formatEmailReview(notes: PageNotes, opts: EmailOptions = {}): string {
  const maxQuote = opts.maxQuoteLength ?? 160;
  const items: string[][] = [];
  for (const page of [...notes.keys()].sort((a, b) => a - b)) {
    const note = notes.get(page) ?? "";
    if (!note.trim()) continue;
    const st = parseNote(note);
    if (st.pageComment) {
      const body = splitLines(st.pageComment);
      items.push([`p. ${page}: ${body[0]}`, ...body.slice(1)]);
    }
    for (const c of st.comments) {
      const head = c.quote.head;
      const text = c.quote.fence.content;
      const printed = head.line && text.trim() ? opts.printedLines?.(page, head, text) ?? null : null;
      const quote = shortenQuote(flattenQuote(printed ? stripPrintedNumbers(text, printed) : text), maxQuote);
      let loc = `p. ${page}`;
      if (printed && opts.showPrintedLines !== false) loc += `, ${linesLabel(printed)}`;
      else if (!quote && head.area) loc += `, marked area (${areaLabel(head.area)})`;
      const first = quote ? `${loc}: "${quote}"` : loc;
      const body = c.body ? trimBlankLines(splitLines(c.body)) : [];
      items.push([first, ...body]);
    }
  }
  if (!items.length) return "";
  const out: string[] = [];
  items.forEach((lines, k) => {
    const num = `${k + 1}. `;
    const pad = " ".repeat(num.length);
    out.push(num + lines[0], ...indent(lines.slice(1), pad), "");
  });
  out.pop();
  return out.join("\n") + "\n";
}
