// Email version of a review: plain text for pasting into an email to the author, as reviewers usually write
// it ("p. 3, l. 12: "..." -> comment"). Unlike the review file (§4.1) this is not a round-trippable contract:
// no header, no history, no fences, and line numbers are the ones PRINTED in the PDF (LaTeX `lineno`), which
// the author can see, never the app's own §4.4 numbers. Without printed numbers the quote alone locates the
// comment.
import { parseNote, splitLines, trimBlankLines } from "./blocks";
import {
  DEFAULT_EMAIL_FORMAT,
  markerText,
  renderTemplate,
  renderTemplateSpans,
  spanLinesText,
  type EmailCase,
  type EmailFormat,
  type TemplateSpan,
} from "./emailFormat";
import { computeItemBoxes, isCjk, isTextItem } from "./lines";
import type { AnyTextItem, LineRange, PageLines, PageNotes, QuoteHead, ViewportLike } from "./types";
import { OVERALL_NOTE } from "./types";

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

/**
 * Which line numbers the locations show: those printed in the PDF (LaTeX lineno, found through `printedLines`),
 * PDF Reviewer's own (the quote head's `line`, as in the notes), "auto" (per quote: the printed ones where found,
 * PDF Reviewer's otherwise, e.g. on pages without lineno), or none.
 */
export type EmailLineNumbers = "auto" | "printed" | "app" | "none";
export const EMAIL_LINE_NUMBERS: readonly EmailLineNumbers[] = ["auto", "printed", "app", "none"];

export interface EmailOptions {
  /** Printed line range for a quote on `page` (null = none, quote only). */
  printedLines?: (page: number, head: QuoteHead, quoteText: string) => LineRange | null;
  /**
   * Which line numbers to show (default "printed", or "none" when showPrintedLines is false). Printed numbers that a
   * selection across lines picked up from the margin are dropped from the quote whatever is shown
   * (see stripPrintedNumbers).
   */
  lineNumbers?: EmailLineNumbers;
  /** Older switch for lineNumbers "printed" (true, default) / "none" (false); lineNumbers wins when set. */
  showPrintedLines?: boolean;
  /**
   * Group the comments by page: each page starts with the pageHeading template, and {page} is empty in the comment
   * templates (put it in an optional part, "[[p. {page}, ]]", so it drops out). Numbering runs on across pages.
   */
  groupByPage?: boolean;
  /** Shorten quotes longer than this many characters to "start … end" (0 = never). Default 160. */
  maxQuoteLength?: number;
  /** Output format (default DEFAULT_EMAIL_FORMAT). */
  format?: EmailFormat;
  /** {file} {reviewer} {date}. */
  context?: EmailContext;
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

function areaLabel(area: [number, number, number, number]): string {
  const cy = (area[1] + area[3]) / 2;
  const cx = (area[0] + area[2]) / 2;
  const v = cy < 34 ? "top" : cy > 66 ? "bottom" : "middle";
  const h = cx < 34 ? " left" : cx > 66 ? " right" : "";
  return v === "middle" && !h ? "middle" : `${v}${h}`;
}

/** Context fields for the header / footer (and available in every template). */
export interface EmailContext {
  file?: string;
  reviewer?: string;
  /** e.g. "2026-12-01". */
  date?: string;
}

/**
 * The whole review as plain text for an email, in a user-defined format (emailFormat.ts; default:
 *
 *     1. p. 3, l. 12: "quoted text"
 *        comment
 *
 *     2. p. 3: page comment (text before the first quote)
 *
 * ). Pages ascending, notes in order. Fields per comment: {n} running number, {page} physical PDF page (1-based),
 * {lines} the line label (lineSingle / lineRange with {start} {end}) when the quote has line numbers of the chosen
 * kind (EmailOptions.lineNumbers), {quote} the quote flattened to one line, {comment} the comment as written, {area} the
 * rough position of a marked area without text ("top right"). Each comment is rendered with the template of its
 * case (collectEmailItems). Header / footer get {file} {reviewer} {date}
 * {count}. Grouped by page, each page's comments follow its pageHeading ({page}). The overall comment (PageNotes key 0)
 * comes as written after the header. Ends with a single LF; "" when there are no notes.
 */
export function formatEmailReview(notes: PageNotes, opts: EmailOptions = {}): string {
  return renderEmail(notes, opts).text;
}

/** Which part of the format produced a block of the email text ("overall": the overall comment, as written). */
export type EmailBlockKind = EmailCase | "pageHeading" | "header" | "footer" | "overall";

/** A block of the email text: a comment (with its case), or the greeting / closing; lines as tagged spans. */
export interface EmailBlock {
  kind: EmailBlockKind;
  /** Comments and page headings: PDF page; comments: running number. */
  page?: number;
  n?: number;
  /** Comments with printed line numbers: which template rendered {lines}. */
  lineKind?: "lineSingle" | "lineRange";
  /** Spans: `field` is the template field (or "marker" for the list marker); undefined = template text. */
  lines: TemplateSpan[][];
  /** A blank line comes before this block in the text. */
  gapBefore: boolean;
}

export interface RenderedEmail {
  /** The email text (what is copied). */
  text: string;
  /**
   * The same text as blocks, in order. A blank line (gapBefore) after the greeting, before the closing and before each
   * page heading; between comments, and after a page heading, only with blankLineBetween.
   */
  blocks: EmailBlock[];
}

function trimBlankSpanLines(lines: TemplateSpan[][]): TemplateSpan[][] {
  const blank = (l: TemplateSpan[]) => l.every((s) => s.text.trim() === "");
  let a = 0;
  let b = lines.length;
  while (a < b && blank(lines[a])) a++;
  while (b > a && blank(lines[b - 1])) b--;
  return lines.slice(a, b);
}

/** Prefix the marker to the first line and indent the other non-blank lines by its width. */
function withMarker(lines: TemplateSpan[][], marker: string): TemplateSpan[][] {
  if (!marker || !lines.length) return lines;
  const pad = " ".repeat(Array.from(marker).length);
  return lines.map((l, i) => (i === 0 ? [{ text: marker, field: "marker" }, ...l] : l.length ? [{ text: pad }, ...l] : l));
}

/**
 * The email as text and as tagged blocks (which template made which part, which field made which text), so the
 * dialog can show how each part was recognized. `text` is exactly what formatEmailReview returns.
 */
export function renderEmail(notes: PageNotes, opts: EmailOptions = {}): RenderedEmail {
  const fmt = opts.format ?? DEFAULT_EMAIL_FORMAT;
  const items = collectEmailItems(notes, opts);
  // The overall comment (about the whole PDF) comes as written, after the greeting and before the comments.
  const overall = trimBlankLines(splitLines(notes.get(OVERALL_NOTE) ?? ""));
  if (!items.length && !overall.length) return { text: "", blocks: [] };

  const count = String(items.length);
  const frameVars = { ...EMPTY_VARS, ...contextVars(opts), count };
  const block = (kind: EmailBlockKind, tpl: string, vars: Record<string, string>): EmailBlock => ({
    kind,
    lines: trimBlankSpanLines(renderTemplateSpans(tpl, vars)),
    gapBefore: false,
  });
  const body: EmailBlock[] = [];
  items.forEach((it, k) => {
    if (opts.groupByPage && it.page !== items[k - 1]?.page) {
      body.push({ ...block("pageHeading", fmt.pageHeading, { ...EMPTY_VARS, ...contextVars(opts), page: String(it.page) }), page: it.page });
    }
    const c = block(it.case, fmt[it.case], { ...it.vars, n: String(k + 1), count });
    body.push({ ...c, page: it.page, n: k + 1, lineKind: it.lineKind, lines: withMarker(c.lines, markerText(fmt.marker, k + 1)) });
  });
  const overallBlock: EmailBlock = { kind: "overall", lines: overall.map((l) => (l ? [{ text: l }] : [])), gapBefore: false };
  const blocks = [block("header", fmt.header, frameVars), overallBlock, ...body, block("footer", fmt.footer, frameVars)].filter((b) => b.lines.length > 0);

  const out: string[] = [];
  blocks.forEach((b, i) => {
    const prev = blocks[i - 1];
    b.gapBefore =
      !!prev && (prev.kind === "header" || prev.kind === "overall" || b.kind === "footer" || b.kind === "pageHeading" || fmt.blankLineBetween);
    if (b.gapBefore) out.push("");
    out.push(...spanLinesText(b.lines));
  });
  return { text: out.join("\n") + "\n", blocks };
}

/** One comment of the email: its case (which template renders it) and its field values ({n} {count} not set yet). */
export interface EmailItem {
  case: EmailCase;
  page: number;
  /** Set when line numbers are shown: which template renders {lines}. */
  lineKind?: "lineSingle" | "lineRange";
  vars: Record<string, string>;
}

const EMPTY_VARS = { n: "", page: "", lines: "", start: "", end: "", quote: "", comment: "", area: "", count: "" };

function contextVars(opts: EmailOptions) {
  return { file: opts.context?.file ?? "", reviewer: opts.context?.reviewer ?? "", date: opts.context?.date ?? "" };
}

/**
 * The comments of the review in email order, each with its case:
 * a quote with line numbers of the chosen kind (EmailOptions.lineNumbers) -> quoteLines; a quote without -> quoteNoLines;
 * a marked area without text -> areaItem; a page comment (or a quote block with neither text nor area) -> pageItem.
 */
export function collectEmailItems(notes: PageNotes, opts: EmailOptions = {}): EmailItem[] {
  const fmt = opts.format ?? DEFAULT_EMAIL_FORMAT;
  const maxQuote = opts.maxQuoteLength ?? 160;
  const ctx = contextVars(opts);
  const empty = EMPTY_VARS;
  const source: EmailLineNumbers = opts.lineNumbers ?? (opts.showPrintedLines === false ? "none" : "printed");
  /** {page} in the comment templates (empty when grouped: the page heading carries it). */
  const pageVar = (page: number) => (opts.groupByPage ? "" : String(page));

  const items: EmailItem[] = [];
  for (const page of [...notes.keys()].filter((p) => p >= 1).sort((a, b) => a - b)) {
    const note = notes.get(page) ?? "";
    if (!note.trim()) continue;
    const st = parseNote(note);
    if (st.pageComment) {
      items.push({ case: "pageItem", page, vars: { ...empty, ...ctx, page: pageVar(page), comment: st.pageComment } });
    }
    for (const c of st.comments) {
      const head = c.quote.head;
      const text = c.quote.fence.content;
      const printed = head.line && text.trim() ? opts.printedLines?.(page, head, text) ?? null : null;
      const quote = shortenQuote(flattenQuote(printed ? stripPrintedNumbers(text, printed) : text), maxQuote);
      const shown = !quote
        ? null
        : source === "printed"
          ? printed
          : source === "app"
            ? (head.line ?? null)
            : source === "auto"
              ? (printed ?? head.line ?? null)
              : null;
      const start = shown ? String(shown.start) : "";
      const end = shown ? String(shown.end) : "";
      const lines = shown
        ? renderTemplate(shown.end > shown.start ? fmt.lineRange : fmt.lineSingle, { start, end }).join(" ")
        : "";
      const body = c.body ? trimBlankLines(splitLines(c.body)).join("\n") : "";
      const area = !quote && head.area ? areaLabel(head.area) : "";
      const kase: EmailCase = quote ? (shown ? "quoteLines" : "quoteNoLines") : area ? "areaItem" : "pageItem";
      const lineKind = shown ? (shown.end > shown.start ? "lineRange" : "lineSingle") : undefined;
      items.push({ case: kase, page, lineKind, vars: { ...empty, ...ctx, page: pageVar(page), lines, start, end, quote, comment: body, area } });
    }
  }
  return items;
}

/** Number of comments per case (for the format editor). */
export function emailCaseCounts(notes: PageNotes, opts: EmailOptions = {}): Record<EmailCase, number> {
  const counts: Record<EmailCase, number> = { quoteLines: 0, quoteNoLines: 0, areaItem: 0, pageItem: 0 };
  for (const it of collectEmailItems(notes, opts)) counts[it.case]++;
  return counts;
}
