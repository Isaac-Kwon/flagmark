// Compact SyncTeX parser (§10.1). Written for this project (no vendored code); it reads the subset the
// app needs: Input lines, sheets ({n ... }n), hboxes / void boxes and the point records (x, k, g, $)
// with their tag/line, plus the conversion header (Unit, Magnification, X/Y Offset) and the
// "Post scriptum" overrides. Pure and DOM-free (unit tested in apps/web/test/synctex.test.ts).
//
// Coordinate conversion follows synctex_parser.c (TeX Live, synctex 1.x):
//   unit     = Unit * Magnification / 1000 / 65781.76      (65781.76 sp per bp = 65536 * 72.27 / 72)
//              (times the post scriptum Magnification when present)
//   x_offset = post scriptum "X Offset" (a TeX dimension) / 65781.76, else X Offset * Unit / 65781.76
//   visible h = h * unit + x_offset, visible v = v * unit + y_offset
// The result is in PDF points (bp) measured from the top-left corner of the page, y down, i.e. the
// same space as pdf.js `page.getViewport({ scale: 1 })` for an unrotated page.

/** sp per bp. */
export const SP_PER_BP = (65536 * 72.27) / 72; // 65781.76

/** Raw records of one sheet (values in raw synctex units; see SynctexData.toBp*). */
export interface SynctexSheet {
  page: number;
  /** hboxes and void hboxes, stride BOX_STRIDE: tag, line, h, v, width, height, depth. */
  boxes: Int32Array;
  /**
   * point records (x, k, g, $), stride POINT_STRIDE: tag, line, h, v, line of the enclosing hbox (or -1),
   * kind (POINT_X / POINT_KERN / POINT_GLUE / POINT_MATH).
   */
  points: Int32Array;
}

export const BOX_STRIDE = 7;
export const POINT_STRIDE = 6;
export const POINT_X = 0;
export const POINT_KERN = 1;
export const POINT_GLUE = 2;
export const POINT_MATH = 3;

export interface SynctexData {
  /** tag -> path exactly as written in the file. */
  inputs: Map<number, string>;
  /** 1-based sheet number -> records. */
  sheets: Map<number, SynctexSheet>;
  /** Highest sheet number seen. */
  numPages: number;
  /** Conversion factor raw -> bp. */
  unit: number;
  /** Offsets in bp. */
  xOffset: number;
  yOffset: number;
}

export function toBpX(d: SynctexData, h: number): number {
  return h * d.unit + d.xOffset;
}
export function toBpY(d: SynctexData, v: number): number {
  return v * d.unit + d.yOffset;
}
/** Convert a length (no offset). */
export function lenToBp(d: SynctexData, len: number): number {
  return len * d.unit;
}

/** TeX dimension ("1in", "-12.5pt", "3bp", "1234" = sp) -> sp. Null when unparsable. */
export function parseDimension(s: string): number | null {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z]{2})?\s*$/i.exec(s);
  if (!m) return null;
  const f = Number(m[1]);
  const unit = (m[2] ?? "sp").toLowerCase();
  const pt = 65536;
  const factor: Record<string, number> = {
    sp: 1,
    pt,
    bp: SP_PER_BP,
    in: 72.27 * pt,
    cm: (72.27 / 2.54) * pt,
    mm: (72.27 / 25.4) * pt,
    pc: 12 * pt,
    dd: (1238 / 1157) * pt,
    cc: ((12 * 1238) / 1157) * pt,
    nd: (685 / 642) * pt,
    nc: ((12 * 685) / 642) * pt,
  };
  const k = factor[unit];
  return k === undefined || !Number.isFinite(f) ? null : f * k;
}

// "(tag,line[,column]:h,v:W,H,D", "x tag,line[,column]:h,v", "k tag,line:h,v:W"
const RECORD_RE = /^(-?\d+),(-?\d+)(?:,-?\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;

class Growable {
  private buf: Int32Array;
  length = 0;
  constructor(cap = 1024) {
    this.buf = new Int32Array(cap);
  }
  push6(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.ensure(6);
    const o = this.length;
    this.buf[o] = a;
    this.buf[o + 1] = b;
    this.buf[o + 2] = c;
    this.buf[o + 3] = d;
    this.buf[o + 4] = e;
    this.buf[o + 5] = f;
    this.length += 6;
  }
  push7(a: number, b: number, c: number, d: number, e: number, f: number, g: number): void {
    this.ensure(7);
    const o = this.length;
    this.buf[o] = a;
    this.buf[o + 1] = b;
    this.buf[o + 2] = c;
    this.buf[o + 3] = d;
    this.buf[o + 4] = e;
    this.buf[o + 5] = f;
    this.buf[o + 6] = g;
    this.length += 7;
  }
  private ensure(n: number): void {
    if (this.length + n <= this.buf.length) return;
    const next = new Int32Array(Math.max(this.buf.length * 2, this.length + n));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  done(): Int32Array {
    return this.buf.slice(0, this.length);
  }
}

/** Thrown for input that is not a SyncTeX file at all. */
export class SynctexFormatError extends Error {}

/**
 * Parse an uncompressed SyncTeX file. Unknown records are skipped; the parse never throws on odd
 * content records, only when the "SyncTeX Version" preamble is missing.
 */
export function parseSynctex(text: string): SynctexData {
  if (!/^﻿?SyncTeX Version:/.test(text)) throw new SynctexFormatError("Not a SyncTeX file");
  const inputs = new Map<number, string>();
  const sheets = new Map<number, SynctexSheet>();
  let preUnit = 0;
  let preMag = 0;
  let preX = 0;
  let preY = 0;
  let postMag: number | null = null;
  let postX: number | null = null;
  let postY: number | null = null;
  let section: "preamble" | "content" | "postamble" | "post" = "preamble";
  let numPages = 0;

  let sheet = 0;
  let boxes: Growable | null = null;
  let points: Growable | null = null;
  // Stack of open boxes: line number for hboxes, -1 for vboxes.
  const stack: number[] = [];
  let formDepth = 0;

  const closeSheet = () => {
    if (sheet > 0 && boxes && points) sheets.set(sheet, { page: sheet, boxes: boxes.done(), points: points.done() });
    sheet = 0;
    boxes = points = null;
    stack.length = 0;
  };

  let pos = 0;
  const n = text.length;
  while (pos < n) {
    let end = text.indexOf("\n", pos);
    if (end < 0) end = n;
    let line = text.slice(pos, end);
    pos = end + 1;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line === "") continue;

    if (line.startsWith("Input:")) {
      const m = /^Input:(\d+):(.*)$/.exec(line);
      if (m) inputs.set(Number(m[1]), m[2]);
      continue;
    }

    if (section === "preamble") {
      const m = /^([A-Za-z ]+):(.*)$/.exec(line);
      if (!m) continue;
      const [, key, val] = m;
      if (key === "Unit") preUnit = Number(val) || 0;
      else if (key === "Magnification") preMag = Number(val) || 0;
      else if (key === "X Offset") preX = Number(val) || 0;
      else if (key === "Y Offset") preY = Number(val) || 0;
      else if (key === "Content") section = "content";
      continue;
    }

    if (section === "postamble" || section === "post") {
      if (line.startsWith("Post scriptum:")) {
        section = "post";
        continue;
      }
      if (section !== "post") continue;
      const m = /^([A-Za-z ]+):(.*)$/.exec(line);
      if (!m) continue;
      const [, key, val] = m;
      if (key === "Magnification") {
        const f = Number(val);
        if (Number.isFinite(f) && f > 0) postMag = f;
      } else if (key === "X Offset") postX = parseDimension(val);
      else if (key === "Y Offset") postY = parseDimension(val);
      continue;
    }

    // Content section.
    const c = line[0];
    if (line.startsWith("Postamble:")) {
      closeSheet();
      section = "postamble";
      continue;
    }
    if (c === "{") {
      closeSheet();
      sheet = parseInt(line.slice(1), 10) || 0;
      if (sheet > numPages) numPages = sheet;
      boxes = new Growable();
      points = new Growable(4096);
      continue;
    }
    if (c === "}") {
      closeSheet();
      continue;
    }
    if (c === "<") {
      formDepth++;
      continue;
    }
    if (c === ">") {
      formDepth = Math.max(0, formDepth - 1);
      continue;
    }
    if (!boxes || !points || formDepth > 0) continue;
    if (c === ")" || c === "]") {
      stack.pop();
      continue;
    }
    if (c !== "(" && c !== "[" && c !== "h" && c !== "v" && c !== "x" && c !== "k" && c !== "g" && c !== "$") continue;
    const m = RECORD_RE.exec(line.slice(1));
    if (!m) {
      if (c === "(" || c === "[") stack.push(-1); // keep the nesting balanced
      continue;
    }
    const tag = Number(m[1]);
    const ln = Number(m[2]);
    const h = Number(m[3]);
    const v = Number(m[4]);
    if (c === "(" || c === "h") {
      const w = m[5] !== undefined ? Number(m[5]) : 0;
      const ht = m[6] !== undefined ? Number(m[6]) : 0;
      const dp = m[7] !== undefined ? Number(m[7]) : 0;
      (boxes as Growable).push7(tag, ln, h, v, w, ht, dp);
      if (c === "(") stack.push(ln);
    } else if (c === "[") {
      stack.push(-1);
    } else if (c === "v") {
      // void vbox: no text baseline, ignore
    } else {
      let encl = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i] >= 0) {
          encl = stack[i];
          break;
        }
      }
      const kind = c === "x" ? POINT_X : c === "k" ? POINT_KERN : c === "g" ? POINT_GLUE : POINT_MATH;
      (points as Growable).push6(tag, ln, h, v, encl, kind);
    }
  }
  closeSheet();

  if (!(preUnit > 0)) preUnit = 8192;
  if (!(preMag > 0)) preMag = 1000;
  const unit = ((preUnit / SP_PER_BP) * preMag) / 1000 * (postMag ?? 1);
  const xOffset = postX !== null ? postX / SP_PER_BP : (preX * preUnit) / SP_PER_BP;
  const yOffset = postY !== null ? postY / SP_PER_BP : (preY * preUnit) / SP_PER_BP;
  return { inputs, sheets, numPages, unit, xOffset, yOffset };
}
