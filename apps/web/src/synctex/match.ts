// Same-build check and source lookup on parsed SyncTeX data (§10.1, §10.3 first bullet). Pure.
// All geometry is in PDF points, viewport space at scale 1 (top-left origin, y down).
import { isTextItem, type AnyTextItem, type TextItemLike, type TextPos, type ViewportLike } from "@pdf-reviewer/core";
import { BOX_STRIDE, POINT_STRIDE, POINT_X, lenToBp, toBpX, toBpY, type SynctexData } from "./parse";

/** Baseline tolerance of the same-build check and the source lookup (§10.1: 2 pt). */
export const BASELINE_TOL = 2;
/** Required share of sampled lines that match an hbox (§10.1: 90%). */
export const MATCH_RATIO = 0.9;
/** Fewer sampled lines than this cannot prove anything: treated as a mismatch. */
export const MIN_SAMPLES = 3;

/** A text line of the PDF (from the §4.4 line model). */
export interface SampleLine {
  page: number;
  /** Baseline y. */
  y: number;
  x0: number;
  x1: number;
}

export interface VerifyResult {
  ok: boolean;
  matched: number;
  total: number;
  reason: "ok" | "pageCount" | "tooFewSamples" | "baselines";
}

/** Does an hbox of the sheet have its baseline within the tolerance and overlap [x0, x1]? */
function lineHasBox(d: SynctexData, s: SampleLine): boolean {
  const sheet = d.sheets.get(s.page);
  if (!sheet) return false;
  const b = sheet.boxes;
  for (let o = 0; o < b.length; o += BOX_STRIDE) {
    const v = toBpY(d, b[o + 3]);
    if (Math.abs(v - s.y) > BASELINE_TOL) continue;
    const h0 = toBpX(d, b[o + 2]);
    const h1 = h0 + lenToBp(d, b[o + 4]);
    if (h1 + BASELINE_TOL >= s.x0 && h0 - BASELINE_TOL <= s.x1) return true;
  }
  return false;
}

/**
 * Same-build check (§10.1): equal page count, and at least 90% of the sampled text lines have an
 * hbox whose baseline lies within 2 pt.
 */
export function verifySameBuild(d: SynctexData, numPages: number, samples: ReadonlyArray<SampleLine>): VerifyResult {
  const total = samples.length;
  if (d.numPages !== numPages) return { ok: false, matched: 0, total, reason: "pageCount" };
  if (total < MIN_SAMPLES) return { ok: false, matched: 0, total, reason: "tooFewSamples" };
  let matched = 0;
  for (const s of samples) if (lineHasBox(d, s)) matched++;
  const ok = matched / total >= MATCH_RATIO;
  return { ok, matched, total, reason: ok ? "ok" : "baselines" };
}

/** A horizontal stretch of selected text on one baseline. */
export interface SelectionSegment {
  y: number;
  x0: number;
  x1: number;
}

export interface SrcRange {
  path: string;
  start: number;
  end: number;
}

interface Hit {
  tag: number;
  line: number;
  encl: number;
  seg: number;
  x: number;
}

/**
 * Source range for a selection on `page`: the SyncTeX records lying on the selected text (first to
 * last record, reading order) give the file and line range. `paths` maps tags to relative paths
 * (null = not usable). Returns null when nothing usable overlaps.
 *
 * Glue, kern and math records (g/k/$) carry the input line where that node was read and sit at the
 * node's end; `x` records (character runs) repeat the line of the preceding node, so they are only a
 * fallback (single words). A record at the very start of the selected text belongs to the space before
 * it (often from the previous source line) and is skipped. The first record of a paragraph line may
 * carry the paragraph's end line (the line of the enclosing hbox); records whose line equals their
 * enclosing hbox's line are ignored when other records give different lines. Without any point
 * record the innermost overlapping hbox is used.
 */
export function srcForSelection(
  d: SynctexData,
  page: number,
  segments: ReadonlyArray<SelectionSegment>,
  paths: ReadonlyMap<number, string | null>,
): SrcRange | null {
  const sheet = d.sheets.get(page);
  if (!sheet || segments.length === 0) return null;
  const tol = BASELINE_TOL;
  const hits: Hit[] = [];
  const p = sheet.points;
  const collect = (withX: boolean, slack: number) => {
    segments.forEach((s, si) => {
      for (let o = 0; o < p.length; o += POINT_STRIDE) {
        if (!withX && p[o + 5] === POINT_X) continue;
        if (!paths.get(p[o])) continue;
        const v = toBpY(d, p[o + 3]);
        if (Math.abs(v - s.y) > tol) continue;
        const x = toBpX(d, p[o + 2]);
        if (x <= s.x0 + 0.5 || x > s.x1 + slack) continue;
        hits.push({ tag: p[o], line: p[o + 1], encl: p[o + 4], seg: si, x });
      }
    });
  };
  collect(false, 1);
  // Single word / no inner space: also take the run record and the space right after the text.
  if (hits.length === 0) collect(true, 6);

  if (hits.length === 0) {
    // Fallback: innermost hbox overlapping each segment.
    const b = sheet.boxes;
    for (let si = 0; si < segments.length; si++) {
      const s = segments[si];
      let best = -1;
      let bestW = Infinity;
      for (let o = 0; o < b.length; o += BOX_STRIDE) {
        if (!paths.get(b[o])) continue;
        const v = toBpY(d, b[o + 3]);
        if (Math.abs(v - s.y) > tol) continue;
        const h0 = toBpX(d, b[o + 2]);
        const w = lenToBp(d, b[o + 4]);
        if (h0 + w < s.x0 || h0 > s.x1) continue;
        if (w < bestW) {
          bestW = w;
          best = o;
        }
      }
      if (best >= 0) hits.push({ tag: b[best], line: b[best + 1], encl: -1, seg: si, x: toBpX(d, b[best + 2]) });
    }
  }
  if (hits.length === 0) return null;

  hits.sort((a, b) => a.seg - b.seg || a.x - b.x);
  const tag = hits[0].tag;
  const same = hits.filter((h) => h.tag === tag && h.line > 0);
  if (same.length === 0) return null;
  const precise = same.filter((h) => h.line !== h.encl);
  const use = precise.length > 0 ? precise : same;
  let start = Infinity;
  let end = -Infinity;
  for (const h of use) {
    if (h.line < start) start = h.line;
    if (h.line > end) end = h.line;
  }
  return { path: paths.get(tag)!, start, end };
}

function apply(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Baseline segments (viewport coords) of the selected part of every horizontal text item. */
export function selectionSegments(
  items: ReadonlyArray<AnyTextItem>,
  viewport: ViewportLike,
  start: TextPos,
  end: TextPos,
): SelectionSegment[] {
  if (end.item < start.item || (end.item === start.item && end.offset < start.offset)) [start, end] = [end, start];
  const vt = viewport.transform;
  const out: SelectionSegment[] = [];
  for (let i = Math.max(0, start.item); i <= end.item && i < items.length; i++) {
    const it = items[i];
    if (!isTextItem(it) || it.str.trim() === "") continue;
    const item = it as TextItemLike;
    const [a, b, , , e, f] = item.transform;
    const s = Math.hypot(a, b);
    if (!(s > 0) || Math.abs(b) > 1e-3 * s) continue; // rotated text: no reliable baseline
    const len = item.str.length;
    const from = i === start.item ? Math.min(start.offset, len) / len : 0;
    const to = i === end.item ? Math.min(end.offset, len) / len : 1;
    if (to <= from) continue;
    const w = Number.isFinite(item.width) ? item.width : 0;
    const [xa, y] = apply(vt, e + from * w * Math.sign(a), f);
    const [xb] = apply(vt, e + to * w * Math.sign(a), f);
    out.push({ y, x0: Math.min(xa, xb), x1: Math.max(xa, xb) });
  }
  return out;
}

