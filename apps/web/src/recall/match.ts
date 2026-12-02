// Recall (§8.1): locate a quote's text items inside its line range. DOM-free (unit tested).
//
// Card -> PDF highlights only the items whose text matches the quote (so the other column of a two-column
// page, which shares the same §4.4 line, stays unlit); without a match it falls back to the full line width.
// Matching is whitespace-insensitive after NFC normalization: quote lines are assembled by the same §4.4
// algorithm, but hand edits and inserted separator spaces should not defeat the match.
import type { AnyTextItem, LineRange, PageLine, PageLines, TextItemLike, ViewportLike } from "@pdf-reviewer/core";

/** Axis-aligned box in viewport coordinates at scale 1 (y down), same space as PageLine boxes. */
export interface Rect {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

export interface QuoteLocation {
  /** One rect per highlighted line, in line order. */
  rects: Rect[];
  /** True when every (non-blank) quote line was found inside the line range. */
  matched: boolean;
  /** True when no quote line matched and the rects are the full line boxes of the range. */
  fallback: boolean;
}

/** Leading code points that absorb following marks / conjoining jamo when normalizing piecewise. */
const COMBINING_RE = /[\p{M}ᅠ-ᇿힰ-퟿]/u;
const WS_RE = /\s/u;

/**
 * NFC-normalize `s` and drop all whitespace, keeping for every output UTF-16 unit the index of the
 * original character it came from (so a match can be mapped back to item offsets).
 */
export function normalizeForMatch(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  const cps = Array.from(s);
  let pos = 0;
  let k = 0;
  while (k < cps.length) {
    // A cluster = one code point + following combining marks / conjoining vowels & finals.
    const start = pos;
    let cluster = cps[k];
    pos += cps[k].length;
    k++;
    while (k < cps.length && COMBINING_RE.test(cps[k])) {
      cluster += cps[k];
      pos += cps[k].length;
      k++;
    }
    if (WS_RE.test(cluster)) continue;
    const n = cluster.normalize("NFC");
    for (let i = 0; i < n.length; i++) {
      if (WS_RE.test(n[i])) continue;
      text += n[i];
      map.push(start);
    }
  }
  return { text, map };
}

/** Quote text -> normalized non-empty lines. */
function quoteLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => normalizeForMatch(l).text)
    .filter((l) => l !== "");
}

function isTextItem(it: AnyTextItem | undefined): it is TextItemLike {
  return !!it && typeof (it as TextItemLike).str === "string" && Array.isArray((it as TextItemLike).transform);
}

/**
 * Horizontal extent (viewport coords) of chars [fa, fb] (fractions 0..1) of an item. Uses the same
 * geometry as §4.4 (origin + width along the text direction, mapped through the scale-1 viewport).
 */
export function itemSpanX(item: TextItemLike, viewport: ViewportLike, fa = 0, fb = 1): { x0: number; x1: number } {
  const [a, b, , , e, f] = item.transform;
  const vt = viewport.transform;
  const s = Math.hypot(a, b);
  const ux = s > 0 ? a / s : 1;
  const uy = s > 0 ? b / s : 0;
  const w = Number.isFinite(item.width) ? item.width : 0;
  const ap = (t: number): number => {
    const x = e + w * t * ux;
    const y = f + w * t * uy;
    return vt[0] * x + vt[2] * y + vt[4];
  };
  const p = ap(fa);
  const q = ap(fb);
  return { x0: Math.min(p, q), x1: Math.max(p, q) };
}

/** Rect of the chars [from, to) of `line.text` (offsets into the original, unnormalized text). */
function spanRect(line: PageLine, items: AnyTextItem[], viewport: ViewportLike, from: number, to: number): Rect {
  let x0 = Infinity;
  let x1 = -Infinity;
  line.items.forEach((idx, k) => {
    const it = items[idx];
    if (!isTextItem(it) || it.str.length === 0) return;
    const s = line.itemOffsets[k];
    const e = s + it.str.length;
    const a = Math.max(s, from);
    const b = Math.min(e, to);
    if (a >= b) return;
    if (it.str.trim() === "") return; // whitespace items never define the extent
    const span = itemSpanX(it, viewport, (a - s) / it.str.length, (b - s) / it.str.length);
    x0 = Math.min(x0, span.x0);
    x1 = Math.max(x1, span.x1);
  });
  if (!(x1 > x0)) {
    // Degenerate geometry (zero-width items): use the whole line rather than nothing.
    return { x0: line.x0, x1: line.x1, top: line.top, bottom: line.bottom };
  }
  return { x0, x1, top: line.top, bottom: line.bottom };
}

function lineRect(l: PageLine): Rect {
  return { x0: l.x0, x1: l.x1, top: l.top, bottom: l.bottom };
}

interface Flat {
  text: string;
  /** Per char: 0-based page line and offset in that line's (unnormalized) text. */
  line: number[];
  off: number[];
}

/**
 * Normalized text of the items on page lines [from, to] (0-based), in item (content-stream) order. §4.5 joins
 * soft-wrapped lines into one quote line; in item order a column's lines follow each other, while a page line of a
 * two-column page also holds the other column, so this is where such a quote line is contiguous.
 */
function itemOrderText(pageLines: PageLines, items: AnyTextItem[], from: number, to: number): Flat {
  const flat: Flat = { text: "", line: [], off: [] };
  const posInLine = new Map<number, number>();
  for (let L = from; L <= to; L++) pageLines.lines[L].items.forEach((idx, k) => posInLine.set(idx, k));
  for (let i = 0; i < items.length; i++) {
    const L = pageLines.lineOfItem[i];
    const k = posInLine.get(i);
    const it = items[i];
    if (L < from || L > to || k === undefined || !isTextItem(it)) continue;
    const base = pageLines.lines[L].itemOffsets[k];
    const n = normalizeForMatch(it.str);
    flat.text += n.text;
    for (const o of n.map) {
      flat.line.push(L);
      flat.off.push(base + o);
    }
  }
  return flat;
}

/** A match of one quote line: [from, to) offsets in each page line it covers, in match order. */
type Hit = { line: number; from: number; to: number }[];

type Normalized = { text: string; map: number[] };

/**
 * Find quote line `q` (normalized) at page line `next` or later (0-based, up to `last`): within a single page line
 * first (line order), else in item order across lines (a joined, soft-wrapped quote line), preferring a match that
 * starts at `next` or later.
 */
function findQuoteLine(norm: (L: number) => Normalized, flat: () => Flat, q: string, next: number, last: number): Hit | null {
  for (let L = next; L <= last; L++) {
    const n = norm(L);
    const at = n.text.indexOf(q);
    if (at >= 0) return [{ line: L, from: n.map[at], to: n.map[at + q.length - 1] + 1 }];
  }
  const f = flat();
  let first: Hit | null = null;
  for (let at = f.text.indexOf(q); at >= 0; at = f.text.indexOf(q, at + 1)) {
    const hit: Hit = [];
    for (let i = at; i < at + q.length; i++) {
      const cur = hit[hit.length - 1];
      if (cur && cur.line === f.line[i]) cur.to = Math.max(cur.to, f.off[i] + 1);
      else hit.push({ line: f.line[i], from: f.off[i], to: f.off[i] + 1 });
    }
    if (hit[0].line >= next) return hit;
    first ??= hit;
  }
  return first;
}

function memo<T>(make: () => T): () => T {
  let v: T | undefined;
  return () => (v ??= make());
}

/**
 * Locate a quote inside its `line a-b` range. Quote lines are matched in order, each within the range (preferably
 * after the previously matched page line); a quote line may run over several page lines. No match at all -> full
 * line boxes of the range (fallback). Lines outside the page yield no rects.
 */
export function locateQuote(
  pageLines: PageLines,
  items: AnyTextItem[],
  viewport: ViewportLike,
  range: LineRange,
  text: string,
): QuoteLocation {
  const n = pageLines.lines.length;
  const a = Math.max(1, Math.min(range.start, range.end));
  const b = Math.min(n, Math.max(range.start, range.end));
  if (a > b) return { rects: [], matched: false, fallback: true };
  const qs = quoteLines(text);
  const norm = (L: number) => normalizeForMatch(pageLines.lines[L].text);
  const flat = memo(() => itemOrderText(pageLines, items, a - 1, b - 1));
  const rects: Rect[] = [];
  let found = 0;
  let next = a - 1; // 0-based index of the first line still preferred
  for (const q of qs) {
    const hit = findQuoteLine(norm, flat, q, next, b - 1);
    if (!hit) continue;
    found++;
    for (const h of hit) rects.push(spanRect(pageLines.lines[h.line], items, viewport, h.from, h.to));
    next = Math.max(...hit.map((h) => h.line)) + 1;
  }
  if (found === 0) {
    const full: Rect[] = [];
    for (let L = a - 1; L <= b - 1; L++) full.push(lineRect(pageLines.lines[L]));
    return { rects: full, matched: false, fallback: true };
  }
  return { rects, matched: found === qs.length, fallback: false };
}

/**
 * True when every non-blank quote line occurs (in order, or joined across wrapped lines) somewhere on the page
 * (§8.1 "position uncertain"). Without `items` only single-line matches count.
 */
export function quoteFoundOnPage(pageLines: PageLines, text: string, items?: AnyTextItem[]): boolean {
  const qs = quoteLines(text);
  if (qs.length === 0) return true;
  const last = pageLines.lines.length - 1;
  const norm = memo(() => pageLines.lines.map((l) => normalizeForMatch(l.text)));
  const flat = memo((): Flat => (items ? itemOrderText(pageLines, items, 0, last) : { text: "", line: [], off: [] }));
  let next = 0;
  for (const q of qs) {
    const hit = findQuoteLine((L) => norm()[L], flat, q, next, last);
    if (!hit || hit[0].line < next) return false;
    next = Math.max(...hit.map((h) => h.line)) + 1;
  }
  return true;
}

/** Union of rects (null for an empty list). */
export function unionRect(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  return {
    x0: Math.min(...rects.map((r) => r.x0)),
    x1: Math.max(...rects.map((r) => r.x1)),
    top: Math.min(...rects.map((r) => r.top)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };
}

/**
 * Margin marker placement (scale-1 units). The marker goes into the page margin outside the page's text
 * block (`textBox` = union of all line boxes): the left margin when the quote sits in the left half of the
 * page, the right margin otherwise. `minLeft` keeps left markers clear of the line number overlay.
 * Returns the marker's left edge.
 */
export function markerPlacement(
  box: Rect,
  textBox: Rect,
  width: number,
  markerW: number,
  gap: number,
  minLeft: number,
): { side: "left" | "right"; x: number } {
  const center = (box.x0 + box.x1) / 2;
  const leftX = textBox.x0 - gap - markerW;
  const rightX = textBox.x1 + gap;
  const leftOk = leftX >= minLeft;
  const rightOk = rightX + markerW <= width;
  if (center <= width / 2 ? leftOk || !rightOk : !rightOk && leftOk) {
    return { side: "left", x: leftOk ? leftX : Math.max(0, textBox.x0 - markerW) };
  }
  return { side: "right", x: rightOk ? rightX : Math.max(0, width - markerW) };
}
