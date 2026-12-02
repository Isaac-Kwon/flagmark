// Line numbering algorithm lineAlgo 1 (§4.4) and quote extraction (§4.5). OWNER: core-lines agent.
//
// Pure functions, no DOM: usable in the browser (text layer / virtualized pages) and in Node (tests).
import type {
  AnyTextItem,
  LineRange,
  PageLine,
  PageLines,
  QuoteExtract,
  TextItemLike,
  TextPos,
  ViewportLike,
} from "./types";

/**
 * Text extraction params shared by the text layer and the line computation.
 * Must equal what the pinned pdf.js viewer uses for its text layer.
 * pdfjs-dist 6.5.438 web/pdf_viewer.mjs (TextLayerBuilder.render):
 *   streamTextContent(textContentParams || { includeMarkedContent: true, disableNormalization: true })
 */
export const TEXT_CONTENT_PARAMS = Object.freeze({
  includeMarkedContent: true,
  disableNormalization: true,
});

// ---------------------------------------------------------------------------
// Character classes

/**
 * CJK test used by the spacing rule (§4.4 step 7). Ranges (code points):
 * - Han: U+2E80–U+2FDF (radicals supplement, Kangxi radicals), U+3400–U+4DBF (Ext A),
 *   U+4E00–U+9FFF (unified), U+F900–U+FAFF (compatibility), U+20000–U+3134F (Ext B–H, compat supplement)
 * - CJK symbols & punctuation: U+3000–U+303F
 * - Hiragana U+3040–U+309F, Katakana U+30A0–U+30FF, Katakana phonetic ext. U+31F0–U+31FF
 * - Bopomofo U+3100–U+312F, U+31A0–U+31BF; CJK strokes U+31C0–U+31EF
 * - Hangul: Jamo U+1100–U+11FF, compatibility Jamo U+3130–U+318F, Jamo ext-A U+A960–U+A97F,
 *   syllables U+AC00–U+D7AF, Jamo ext-B U+D7B0–U+D7FF
 * - Enclosed CJK letters/months U+3200–U+32FF, CJK compatibility U+3300–U+33FF
 * - CJK compatibility forms U+FE30–U+FE4F, vertical forms U+FE10–U+FE1F
 * - Halfwidth and fullwidth forms U+FF00–U+FFEF (fullwidth ASCII/punctuation, halfwidth kana/Hangul)
 */
const CJK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x11ff],
  [0x2e80, 0x2fdf],
  [0x3000, 0x303f],
  [0x3040, 0x309f],
  [0x30a0, 0x30ff],
  [0x3100, 0x312f],
  [0x3130, 0x318f],
  [0x31a0, 0x31bf],
  [0x31c0, 0x31ef],
  [0x31f0, 0x31ff],
  [0x3200, 0x32ff],
  [0x3300, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa960, 0xa97f],
  [0xac00, 0xd7af],
  [0xd7b0, 0xd7ff],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe1f],
  [0xfe30, 0xfe4f],
  [0xff00, 0xffef],
  [0x20000, 0x3134f],
];

/** True when the first code point of `ch` is a CJK character (see CJK_RANGES). */
export function isCjk(ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  for (const [lo, hi] of CJK_RANGES) {
    if (cp < lo) return false; // ranges are sorted
    if (cp <= hi) return true;
  }
  return false;
}

function lastCodePoint(s: string): string {
  if (!s) return "";
  const last = s.charCodeAt(s.length - 1);
  if (last >= 0xdc00 && last <= 0xdfff && s.length >= 2) return s.slice(-2);
  return s.slice(-1);
}

const WS_ONLY_RE = /^\s*$/;
const WS_START_RE = /^\s/;
const WS_END_RE = /\s$/;

// ---------------------------------------------------------------------------
// Geometry

/** True for pdf.js text items (as opposed to marked-content begin/end items). */
export function isTextItem(item: AnyTextItem | undefined | null): item is TextItemLike {
  return !!item && typeof (item as TextItemLike).str === "string" && Array.isArray((item as TextItemLike).transform);
}

interface Geo {
  index: number;
  str: string;
  ws: boolean;
  /** Viewport coords (scale 1, y down) of the item origin (transform e, f). */
  x: number;
  y: number;
  /** Viewport x of the end of the item's advance (origin + width along the text direction). */
  endX: number;
  h: number;
  /** Bounding box of the item in viewport coords (origin .. origin + width, baseline .. baseline + h). */
  bx0: number;
  bx1: number;
  by0: number;
  by1: number;
}

function apply(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function buildGeometry(items: AnyTextItem[], viewport: ViewportLike): (Geo | null)[] {
  const vt = viewport.transform;
  const raw: (Geo | null)[] = items.map((item, index) => {
    if (!isTextItem(item) || item.str.length === 0) return null; // marked content / empty strings
    const t = item.transform;
    const [a, b, c, d, e, f] = t;
    const [x, y] = apply(vt, e, f);
    const h = Math.hypot(c, d);
    return {
      index,
      str: item.str,
      ws: WS_ONLY_RE.test(item.str),
      x,
      y,
      endX: x,
      h,
      bx0: x,
      bx1: x,
      by0: y,
      by1: y,
    };
  });

  // Step 2: zero heights fall back to the page median (of non-whitespace items with h > 0,
  // else any text item with h > 0, else 1).
  const nonWsHeights = raw.filter((g): g is Geo => !!g && !g.ws && g.h > 0).map((g) => g.h);
  const anyHeights = raw.filter((g): g is Geo => !!g && g.h > 0).map((g) => g.h);
  const med = nonWsHeights.length ? median(nonWsHeights) : anyHeights.length ? median(anyHeights) : 1;

  for (const g of raw) {
    if (!g) continue;
    if (!(g.h > 0)) g.h = med;
    const item = items[g.index] as TextItemLike;
    const [a, b, c, d, e, f] = item.transform;
    const s = Math.hypot(a, b);
    // Unit vectors (PDF space) along the text direction and the glyph "up" direction.
    const ux = s > 0 ? a / s : 1;
    const uy = s > 0 ? b / s : 0;
    const vs = Math.hypot(c, d);
    const vx = vs > 0 ? c / vs : -uy;
    const vy = vs > 0 ? d / vs : ux;
    const w = Number.isFinite(item.width) ? item.width : 0;
    const p1 = apply(vt, e + w * ux, f + w * uy);
    const p2 = apply(vt, e + g.h * vx, f + g.h * vy);
    const p3 = apply(vt, e + w * ux + g.h * vx, f + w * uy + g.h * vy);
    g.endX = p1[0];
    g.bx0 = Math.min(g.x, p1[0], p2[0], p3[0]);
    g.bx1 = Math.max(g.x, p1[0], p2[0], p3[0]);
    g.by0 = Math.min(g.y, p1[1], p2[1], p3[1]);
    g.by1 = Math.max(g.y, p1[1], p2[1], p3[1]);
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Line text assembly (§4.4 step 7)

interface Piece {
  geo: Geo;
  /** Text of the piece (may be a slice of geo.str for quote extraction). */
  str: string;
}

/**
 * Join pieces (already in x order) into a line. Returns text and the char offset of every piece.
 * A single space is inserted between two adjacent non-whitespace pieces when no whitespace piece lies
 * between them, neither side already has whitespace at the boundary, and the gap exceeds
 * 0.25 × h (0.5 × h when both boundary characters are CJK), h = max of the two pieces' heights.
 */
function assemble(pieces: Piece[]): { text: string; offsets: number[] } {
  let text = "";
  const offsets: number[] = [];
  let prev: Piece | null = null;
  let wsBetween = false;
  for (const p of pieces) {
    if (p.geo.ws) {
      offsets.push(text.length);
      text += p.str;
      wsBetween = true;
      continue;
    }
    if (prev && !wsBetween && p.str && !WS_END_RE.test(text) && !WS_START_RE.test(p.str)) {
      const h = Math.max(prev.geo.h, p.geo.h);
      const gap = p.geo.x - prev.geo.endX;
      const cjk = isCjk(lastCodePoint(prev.str)) && isCjk(p.str);
      if (gap > (cjk ? 0.5 : 0.25) * h) text += " ";
    }
    offsets.push(text.length);
    text += p.str;
    prev = p;
    wsBetween = false;
  }
  return { text, offsets };
}

// ---------------------------------------------------------------------------
// computePageLines (§4.4)

interface LineBuild {
  refY: number;
  refH: number;
  geos: Geo[];
}

function byXThenIndex(a: Geo, b: Geo): number {
  return a.x - b.x || a.index - b.index;
}

/**
 * Line numbering lineAlgo 1 (§4.4).
 * @param items  `page.getTextContent(TEXT_CONTENT_PARAMS).items` (same list as the text layer; indices are kept)
 * @param viewport `page.getViewport({ scale: 1 })` (page rotation only)
 */
export function computePageLines(items: AnyTextItem[], viewport: ViewportLike): PageLines {
  const geos = buildGeometry(items, viewport);
  const lineOfItem = new Int32Array(items.length).fill(-1);

  // Steps 3–4: non-whitespace items sorted by y, then x (then index for determinism).
  const main = geos.filter((g): g is Geo => !!g && !g.ws);
  main.sort((a, b) => a.y - b.y || a.x - b.x || a.index - b.index);

  // Step 5: group against the line's reference (its first item's y and h).
  const builds: LineBuild[] = [];
  let cur: LineBuild | null = null;
  for (const g of main) {
    if (cur && g.y - cur.refY < 0.5 * Math.max(g.h, cur.refH)) {
      cur.geos.push(g);
    } else {
      cur = { refY: g.y, refH: g.h, geos: [g] };
      builds.push(cur);
    }
  }

  // Step 6: a whitespace item goes to the line it would have joined in the step-5 scan, i.e. the last
  // line whose reference y is <= its y, if within 0.5 × max(h_item, h_ref). Failing that (it sits just
  // above a line's reference), the next line under the same tolerance. Otherwise it stays out of every
  // line. Line reference ys are strictly increasing, so this is a binary search.
  for (const g of geos) {
    if (!g || !g.ws) continue;
    let lo = 0;
    let hi = builds.length; // first line with refY > g.y
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (builds[mid].refY <= g.y) lo = mid + 1;
      else hi = mid;
    }
    const within = (lb: LineBuild | undefined) => !!lb && Math.abs(g.y - lb.refY) < 0.5 * Math.max(g.h, lb.refH);
    const target = within(builds[lo - 1]) ? builds[lo - 1] : within(builds[lo]) ? builds[lo] : null;
    if (target) target.geos.push(g);
  }

  // Steps 6–8: sort by x, assemble text, number from the top.
  const lines: PageLine[] = builds.map((lb, li) => {
    lb.geos.sort(byXThenIndex);
    const { text, offsets } = assemble(lb.geos.map((geo) => ({ geo, str: geo.str })));
    const box = lb.geos.filter((g) => !g.ws);
    for (const g of lb.geos) lineOfItem[g.index] = li;
    return {
      number: li + 1,
      items: lb.geos.map((g) => g.index),
      text,
      itemOffsets: offsets,
      y: lb.refY,
      x0: Math.min(...box.map((g) => g.bx0)),
      x1: Math.max(...box.map((g) => g.bx1)),
      top: Math.min(...box.map((g) => g.by0)),
      bottom: Math.max(...box.map((g) => g.by1)),
      itemX0: lb.geos.map((g) => g.bx0),
      itemX1: lb.geos.map((g) => g.bx1),
      itemH: lb.geos.map((g) => g.h),
    };
  });

  return { lines, lineOfItem };
}

/** Line texts in line-number order (index 0 = line 1). */
export function pageLineTexts(pageLines: PageLines): string[] {
  return pageLines.lines.map((l) => l.text);
}

// ---------------------------------------------------------------------------
// extractQuote (§4.5)

function itemLen(items: AnyTextItem[], i: number): number {
  const it = items[i];
  return isTextItem(it) ? it.str.length : 0;
}

/**
 * Snap a position that is not on a line item (marked content, empty string, unplaced whitespace,
 * out of range) to the nearest usable item: forward first for a start position, backward first for
 * an end position. Returns null when the page has no usable item.
 */
function snap(items: AnyTextItem[], pl: PageLines, pos: TextPos, isStart: boolean): TextPos | null {
  const n = items.length;
  const ok = (i: number) => i >= 0 && i < n && pl.lineOfItem[i] >= 0;
  const i0 = Math.trunc(pos.item);
  if (ok(i0)) return { item: i0, offset: Math.max(0, Math.min(Math.trunc(pos.offset), itemLen(items, i0))) };
  const fwd = (): TextPos | null => {
    for (let i = Math.max(0, i0 + 1); i < n; i++) if (ok(i)) return { item: i, offset: 0 };
    return null;
  };
  const back = (): TextPos | null => {
    for (let i = Math.min(n - 1, i0 - 1); i >= 0; i--) if (ok(i)) return { item: i, offset: itemLen(items, i) };
    return null;
  };
  return isStart ? fwd() ?? back() : back() ?? fwd();
}

/**
 * Quote text from a text-layer selection (§4.5).
 *
 * `start`/`end` are (item index, char offset in item.str); their order does not matter. Positions on
 * items that belong to no line (marked content, empty strings, unplaced whitespace) snap to the nearest
 * line item (forward for the start, backward for the end).
 *
 * The selected items are those with index in [start.item, end.item] (the text layer's DOM order); the
 * first and last are cut at their offsets. They are regrouped by the §4.4 lines (top to bottom, x order
 * inside a line, separators as in the full line text), each line is trimmed and NFC-normalized, empty
 * lines are dropped and the rest joined: a space where the PDF only wrapped the line, "\n" at a real break
 * (see joinQuoteLines). The line range spans the first..last non-empty line.
 * Restricting to the selected items keeps the other column out of a two-column quote
 * (§4.4: "단 구분은 ... 인용 텍스트가 한다").
 *
 * Returns `{ lines: { start: 0, end: 0 }, text: "" }` when nothing selectable remains.
 */
export function extractQuote(items: AnyTextItem[], pageLines: PageLines, start: TextPos, end: TextPos): QuoteExtract {
  const empty: QuoteExtract = { lines: { start: 0, end: 0 }, text: "" };
  const before = (a: TextPos, b: TextPos) => a.item < b.item || (a.item === b.item && a.offset < b.offset);
  // Reversed selection: swap first so that snapping directions apply to the real start/end.
  if (before(end, start)) [start, end] = [end, start];
  const s = snap(items, pageLines, start, true);
  const e = snap(items, pageLines, end, false);
  if (!s || !e || before(e, s)) return empty;

  // The column segment of the first/last line: the selection extended to the whole line by item index
  // (content-stream order keeps a column's line together), so a quote that starts or ends mid-line still
  // knows where its lines start and end. Used for geometry only, never for text.
  const lo = extendInLine(pageLines, s.item, -1);
  const hi = extendInLine(pageLines, e.item, 1);
  const out: QuoteLine[] = [];
  for (const line of pageLines.lines) {
    let text = "";
    let prevK = -1;
    const seg: SegItem[] = [];
    line.items.forEach((idx, k) => {
      if (line.itemX0 && line.itemX1 && line.itemH && idx >= lo && idx <= hi) {
        const str = (items[idx] as TextItemLike).str;
        if (!WS_ONLY_RE.test(str)) seg.push({ str, x0: line.itemX0[k], x1: line.itemX1[k], h: line.itemH[k] });
      }
      if (idx < s.item || idx > e.item) return;
      const str = (items[idx] as TextItemLike).str;
      const from = idx === s.item ? s.offset : 0;
      const to = idx === e.item ? e.offset : str.length;
      if (to <= from) return;
      const piece = str.slice(from, to);
      if (prevK >= 0) {
        // Separator between two selected items: the full line's text between them when they are
        // adjacent (the inserted "" or " "), otherwise a single space iff that skipped stretch has whitespace.
        const prevIdx = line.items[prevK];
        const prevEnd = line.itemOffsets[prevK] + (items[prevIdx] as TextItemLike).str.length;
        const gap = line.text.slice(prevEnd, line.itemOffsets[k]);
        const sep = k === prevK + 1 ? gap : /\s/.test(gap) ? " " : "";
        if (sep && !WS_END_RE.test(text) && !WS_START_RE.test(piece)) text += sep;
      }
      text += piece;
      prevK = k;
    });
    text = text.trim().normalize("NFC");
    if (text) out.push({ number: line.number, text, y: line.y, seg: segmentGeometry(seg) });
  }
  if (out.length === 0) return empty;
  const lines: LineRange = { start: out[0].number, end: out[out.length - 1].number };
  return { lines, text: joinQuoteLines(out) };
}

// --- Soft wraps vs. real line breaks (§4.5 step 3) ---------------------------------------------------------

interface SegItem {
  str: string;
  x0: number;
  x1: number;
  h: number;
}

interface SegGeometry {
  x0: number;
  x1: number;
  h: number;
  /** Estimated width of the segment's first word. */
  firstWordW: number;
}

interface QuoteLine {
  number: number;
  text: string;
  /** Reference y of the §4.4 line. */
  y: number;
  /** Geometry of the quoted column segment of the line; null without item geometry. */
  seg: SegGeometry | null;
}

/** Last index reached from `i` stepping by `dir` while items stay on i's line (or on no line). */
function extendInLine(pl: PageLines, i: number, dir: 1 | -1): number {
  const li = pl.lineOfItem[i];
  let j = i;
  for (let k = i + dir; k >= 0 && k < pl.lineOfItem.length; k += dir) {
    const l = pl.lineOfItem[k];
    if (l !== li && l !== -1) break;
    j = k;
  }
  return j;
}

const DIGITS_RE = /^\s*\d+\s*$/;
const HANGUL_RE = /[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-퟿]/;

function segmentGeometry(seg: SegItem[]): SegGeometry | null {
  // Printed line numbers (lineno) sit apart from the text: leave them out of the extent.
  if (seg.length > 1 && DIGITS_RE.test(seg[0].str) && seg[1].x0 - seg[0].x1 > seg[0].h) seg = seg.slice(1);
  const n = seg.length;
  if (n > 1 && DIGITS_RE.test(seg[n - 1].str) && seg[n - 1].x0 - seg[n - 2].x1 > seg[n - 1].h) seg = seg.slice(0, -1);
  if (seg.length === 0) return null;
  const first = seg[0];
  const lead = first.str.trimStart();
  // A Chinese/Japanese line can break after any character; Hangul and Latin break between words.
  const ch = lead.codePointAt(0);
  const c0 = ch === undefined ? "" : String.fromCodePoint(ch);
  const wordLen = isCjk(c0) && !HANGUL_RE.test(c0) ? c0.length : (lead.match(/^\S+/)?.[0].length ?? 0);
  const firstWordW = first.str.length > 0 ? ((first.x1 - first.x0) * wordLen) / first.str.length : 0;
  return {
    x0: Math.min(...seg.map((g) => g.x0)),
    x1: Math.max(...seg.map((g) => g.x1)),
    h: Math.max(...seg.map((g) => g.h)),
    firstWordW,
  };
}

/** Bullets that open a list item (LaTeX itemize, Word lists). */
const BULLET_RE = /^[•◦▪▫‣∙●○■□➢►▶▸✓]/u;
/** A list or reference marker opening a line: bullet, "1." / "1)" / "(a)" / "a)" / "[12]". */
const MARKER_RE = /^(?:[•◦▪▫‣∙●○■□➢►▶▸✓–-]|\(?\d{1,3}[.)]|\(?[a-z][.)]|\(\w{1,4}\)|\[\d{1,4}\])(?=\s)/u;
/** A word hyphenated across the line end. */
const HYPHEN_END_RE = /\p{L}[-­‐‑]$/u;

/**
 * Join quote lines: a line the PDF only wrapped continues with a space, a real break stays "\n".
 * A break is real when the next line opens a bullet item (or, outdented, a hanging-indent list item such as a
 * reference), when the line ended early (the next line's first
 * word would still have fit), when the next line is indented (paragraph indent, display block), or when
 * extra vertical space separates the two. Without item geometry every break is kept.
 */
function joinQuoteLines(out: QuoteLine[]): string {
  if (out.some((l) => !l.seg)) return out.map((l) => l.text).join("\n");
  const segs = out.map((l) => l.seg!);
  const colLeft = Math.min(...segs.map((g) => g.x0));
  const colRight = Math.max(...segs.map((g) => g.x1));
  const gaps = out.slice(1).map((l, i) => l.y - out[i].y);
  const refGap = [...gaps].sort((a, b) => a - b)[(gaps.length - 1) >> 1] ?? 0;
  let text = out[0].text;
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    const ga = a.seg!;
    const gb = b.seg!;
    const h = Math.max(ga.h, gb.h);
    const gap = b.y - a.y;
    const hard =
      BULLET_RE.test(b.text) ||
      (MARKER_RE.test(b.text) && ga.x0 - gb.x0 > 0.7 * h) || // next item of a hanging-indent list
      gap > 2.8 * h ||
      (gaps.length >= 2 && gap > 1.3 * refGap && gap - refGap > 0.4 * h) ||
      (!HYPHEN_END_RE.test(a.text) && colRight - ga.x1 > gb.firstWordW + 0.5 * h) ||
      (!MARKER_RE.test(a.text) && gb.x0 - Math.max(colLeft, ga.x0) > 0.7 * h);
    text += (hard ? "\n" : " ") + b.text;
  }
  return text;
}

// ---------------------------------------------------------------------------
// Area selection (§4.6)

/** Bounding box of a text item in viewport coords at scale 1 (y down). */
export interface ItemBox {
  index: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Whitespace-only item. */
  ws: boolean;
}

/** Boxes of all non-empty text items (marked content and empty strings are skipped). */
export function computeItemBoxes(items: AnyTextItem[], viewport: ViewportLike): ItemBox[] {
  const out: ItemBox[] = [];
  for (const g of buildGeometry(items, viewport)) {
    if (g) out.push({ index: g.index, x0: g.bx0, y0: g.by0, x1: g.bx1, y1: g.by1, ws: g.ws });
  }
  return out;
}

/**
 * Indices of items "inside" a box given in viewport coords at scale 1: for non-whitespace items the
 * intersection of the item box with the area box covers >= 50% of the item box; for whitespace items
 * (and degenerate boxes with no area) the item box center lies inside the area box.
 */
export function itemsInBox(boxes: ItemBox[], area: { x0: number; y0: number; x1: number; y1: number }): Set<number> {
  const set = new Set<number>();
  for (const b of boxes) {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    const ix = Math.min(b.x1, area.x1) - Math.max(b.x0, area.x0);
    const iy = Math.min(b.y1, area.y1) - Math.max(b.y0, area.y0);
    let inside: boolean;
    if (b.ws || !(w > 0) || !(h > 0)) {
      const cx = (b.x0 + b.x1) / 2;
      const cy = (b.y0 + b.y1) / 2;
      inside = cx >= area.x0 && cx <= area.x1 && cy >= area.y0 && cy <= area.y1;
    } else {
      inside = ix > 0 && iy > 0 && ix * iy >= 0.5 * w * h;
    }
    if (inside) set.add(b.index);
  }
  return set;
}

/**
 * Quote text for an arbitrary set of items (area selection, §4.6). Same assembly as extractQuote
 * (§4.4 lines top to bottom, x order, line separators, trim + NFC, empty lines dropped, "\n" join) but
 * the selected items are given as a set of item indices instead of a text range.
 * Returns `{ lines: { start: 0, end: 0 }, text: "" }` when nothing remains.
 */
export function extractItemsText(items: AnyTextItem[], pageLines: PageLines, selected: ReadonlySet<number>): QuoteExtract {
  const out: { number: number; text: string }[] = [];
  for (const line of pageLines.lines) {
    let text = "";
    let prevK = -1;
    line.items.forEach((idx, k) => {
      if (!selected.has(idx)) return;
      const str = (items[idx] as TextItemLike).str;
      if (!str) return;
      if (prevK >= 0) {
        const prevIdx = line.items[prevK];
        const prevEnd = line.itemOffsets[prevK] + (items[prevIdx] as TextItemLike).str.length;
        const gap = line.text.slice(prevEnd, line.itemOffsets[k]);
        const sep = k === prevK + 1 ? gap : /\s/.test(gap) ? " " : "";
        if (sep && !WS_END_RE.test(text) && !WS_START_RE.test(str)) text += sep;
      }
      text += str;
      prevK = k;
    });
    text = text.trim().normalize("NFC");
    if (text) out.push({ number: line.number, text });
  }
  if (out.length === 0) return { lines: { start: 0, end: 0 }, text: "" };
  return { lines: { start: out[0].number, end: out[out.length - 1].number }, text: out.map((l) => l.text).join("\n") };
}
