// Minimal PDF reader and incremental-update writer (pure JS, node:zlib only) for adding an embedded file
// (Catalog /Names /EmbeddedFiles name tree) without rewriting the file: the original bytes are kept and new
// objects, a cross-reference section (table or stream, like the file's last one) and a trailer are appended.
//
// Supported: classic xref tables, xref streams (PDF 1.5, with PNG predictors), hybrid files (/XRefStm), object
// streams, /Prev chains, indirect /Length. Not supported: encrypted files (refused).
import { inflateSync, constants as zc } from "node:zlib";

// ---------------------------------------------------------------------------
// Values (with their span in the text they were parsed from)

export type PdfValue =
  | { k: "num"; v: number }
  | { k: "bool"; v: boolean }
  | { k: "null" }
  | { k: "name"; v: string }
  | { k: "str"; v: string } // bytes as a latin1 string
  | { k: "ref"; num: number; gen: number }
  | { k: "arr"; items: Spanned[] }
  | { k: "dict"; entries: DictEntry[] };

export type Spanned = PdfValue & { start: number; end: number };

export interface DictEntry {
  key: string;
  value: Spanned;
}

export interface PdfObject {
  value: Spanned;
  /** Text (latin1) the spans refer to. */
  src: string;
  /** Raw stream bytes (still encoded) when the object is a stream. */
  stream?: Uint8Array;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set("()<>[]{}/%".split("").map((c) => c.charCodeAt(0)));

export class PdfSyntaxError extends Error {}

class Parser {
  constructor(
    readonly s: string,
    public i = 0,
  ) {}

  skip(): void {
    const s = this.s;
    for (;;) {
      while (this.i < s.length && WS.has(s.charCodeAt(this.i))) this.i++;
      if (s[this.i] === "%") {
        while (this.i < s.length && s[this.i] !== "\n" && s[this.i] !== "\r") this.i++;
        continue;
      }
      return;
    }
  }

  /** A regular token (number, keyword) at the current position, without consuming it. */
  peekWord(): string {
    let j = this.i;
    while (j < this.s.length && !WS.has(this.s.charCodeAt(j)) && !DELIM.has(this.s.charCodeAt(j))) j++;
    return this.s.slice(this.i, j);
  }

  value(): Spanned {
    this.skip();
    const s = this.s;
    const start = this.i;
    const c = s[this.i];
    if (c === undefined) throw new PdfSyntaxError("unexpected end of data");
    if (c === "<" && s[this.i + 1] === "<") {
      this.i += 2;
      const entries: DictEntry[] = [];
      for (;;) {
        this.skip();
        if (s[this.i] === ">" && s[this.i + 1] === ">") {
          this.i += 2;
          break;
        }
        const key = this.value();
        if (key.k !== "name") throw new PdfSyntaxError(`dictionary key expected at ${key.start}`);
        entries.push({ key: key.v, value: this.value() });
      }
      return { k: "dict", entries, start, end: this.i };
    }
    if (c === "<") {
      const close = s.indexOf(">", this.i);
      if (close < 0) throw new PdfSyntaxError("unterminated hex string");
      let hex = s.slice(this.i + 1, close).replace(/[^0-9A-Fa-f]/g, "");
      if (hex.length % 2) hex += "0";
      let v = "";
      for (let j = 0; j < hex.length; j += 2) v += String.fromCharCode(parseInt(hex.slice(j, j + 2), 16));
      this.i = close + 1;
      return { k: "str", v, start, end: this.i };
    }
    if (c === "(") return this.literal(start);
    if (c === "[") {
      this.i++;
      const items: Spanned[] = [];
      for (;;) {
        this.skip();
        if (s[this.i] === "]") {
          this.i++;
          break;
        }
        items.push(this.value());
      }
      return { k: "arr", items, start, end: this.i };
    }
    if (c === "/") {
      let j = this.i + 1;
      while (j < s.length && !WS.has(s.charCodeAt(j)) && !DELIM.has(s.charCodeAt(j))) j++;
      const v = s.slice(this.i + 1, j).replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      this.i = j;
      return { k: "name", v, start, end: j };
    }
    const w = this.peekWord();
    if (w === "") throw new PdfSyntaxError(`unexpected character ${JSON.stringify(c)} at ${this.i}`);
    this.i += w.length;
    if (w === "true" || w === "false") return { k: "bool", v: w === "true", start, end: this.i };
    if (w === "null") return { k: "null", start, end: this.i };
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      // `num gen R`?
      if (/^\d+$/.test(w)) {
        const save = this.i;
        this.skip();
        const g = this.peekWord();
        if (/^\d+$/.test(g)) {
          this.i += g.length;
          this.skip();
          if (this.peekWord() === "R") {
            this.i += 1;
            return { k: "ref", num: Number(w), gen: Number(g), start, end: this.i };
          }
        }
        this.i = save;
      }
      return { k: "num", v: Number(w), start, end: this.i };
    }
    throw new PdfSyntaxError(`unexpected keyword ${w} at ${start}`);
  }

  literal(start: number): Spanned {
    const s = this.s;
    let depth = 0;
    let v = "";
    let j = this.i;
    for (;;) {
      const c = s[j];
      if (c === undefined) throw new PdfSyntaxError("unterminated string");
      if (c === "\\") {
        const d = s[j + 1];
        const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
        if (d in map) {
          v += map[d];
          j += 2;
        } else if (/[0-7]/.test(d)) {
          const m = /^[0-7]{1,3}/.exec(s.slice(j + 1, j + 4))!;
          v += String.fromCharCode(parseInt(m[0], 8) & 0xff);
          j += 1 + m[0].length;
        } else if (d === "\r") j += s[j + 2] === "\n" ? 3 : 2;
        else if (d === "\n") j += 2;
        else j += 1;
        continue;
      }
      if (c === "(") {
        depth++;
        if (depth > 1) v += c;
      } else if (c === ")") {
        depth--;
        if (depth === 0) {
          j++;
          break;
        }
        v += c;
      } else v += c;
      j++;
    }
    this.i = j;
    return { k: "str", v, start, end: j };
  }
}

export function get(d: Spanned | undefined, key: string): Spanned | undefined {
  if (!d || d.k !== "dict") return undefined;
  return d.entries.find((e) => e.key === key)?.value;
}

// ---------------------------------------------------------------------------
// Filters

function pngUnpredict(data: Uint8Array, columns: number, colors = 1, bpc = 8): Uint8Array {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const row = Math.ceil((columns * colors * bpc) / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (row + 1)];
    const inp = data.subarray(r * (row + 1) + 1, (r + 1) * (row + 1));
    const cur = out.subarray(r * row, (r + 1) * row);
    const prev = r > 0 ? out.subarray((r - 1) * row, r * row) : new Uint8Array(row);
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let x = inp[i];
      if (type === 1) x += a;
      else if (type === 2) x += b;
      else if (type === 3) x += (a + b) >> 1;
      else if (type === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = x & 0xff;
    }
  }
  return out;
}

/** Decode a stream with FlateDecode (and PNG/TIFF-less predictors) or no filter. */
export function decodeStream(dict: Spanned, raw: Uint8Array): Uint8Array {
  const f = get(dict, "Filter");
  const filters = !f ? [] : f.k === "arr" ? f.items : [f];
  const parms = get(dict, "DecodeParms");
  const parmList = !parms ? [] : parms.k === "arr" ? parms.items : [parms];
  let data = raw;
  filters.forEach((flt, i) => {
    if (flt.k !== "name" || (flt.v !== "FlateDecode" && flt.v !== "Fl")) throw new Error(`unsupported stream filter ${flt.k === "name" ? flt.v : "?"}`);
    data = new Uint8Array(inflateSync(data, { finishFlush: zc.Z_SYNC_FLUSH }));
    const p = parmList[i];
    const pred = get(p, "Predictor");
    if (pred && pred.k === "num" && pred.v >= 10) {
      const num = (k: string, d: number) => {
        const v = get(p, k);
        return v && v.k === "num" ? v.v : d;
      };
      data = pngUnpredict(data, num("Columns", 1), num("Colors", 1), num("BitsPerComponent", 8));
    } else if (pred && pred.k === "num" && pred.v === 2) throw new Error("TIFF predictor not supported");
  });
  return data;
}

// ---------------------------------------------------------------------------
// Document

type XrefEntry = { t: 1; off: number; gen: number } | { t: 2; stm: number; idx: number } | { t: 0 };

const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

export class PdfDocument {
  readonly src: string;
  readonly xref = new Map<number, XrefEntry>();
  /** Newest trailer dictionary (classic trailer or xref stream dictionary). */
  trailer!: Spanned;
  /** Offset of the newest cross-reference section. */
  readonly startxref: number;
  /** Whether the newest cross-reference section is a stream. */
  xrefIsStream = false;
  private objStms = new Map<number, { src: string; offsets: Map<number, number> }>();

  constructor(readonly bytes: Uint8Array) {
    this.src = latin1(bytes);
    const at = this.src.lastIndexOf("startxref");
    if (at < 0) throw new PdfSyntaxError("no startxref");
    const m = /^startxref\s+(\d+)/.exec(this.src.slice(at, at + 40));
    if (!m) throw new PdfSyntaxError("bad startxref");
    this.startxref = Number(m[1]);
    const seen = new Set<number>();
    let off: number | null = this.startxref;
    let first = true;
    while (off !== null && !seen.has(off)) {
      seen.add(off);
      const { trailer, isStream } = this.readSection(off);
      if (first) {
        this.trailer = trailer;
        this.xrefIsStream = isStream;
        first = false;
      }
      const prev = get(trailer, "Prev");
      off = prev && prev.k === "num" ? prev.v : null;
    }
    if (get(this.trailer, "Encrypt")) throw new Error("encrypted PDF files are not supported");
  }

  private setEntry(num: number, e: XrefEntry) {
    if (!this.xref.has(num)) this.xref.set(num, e);
  }

  private readSection(off: number): { trailer: Spanned; isStream: boolean } {
    const p = new Parser(this.src, off);
    p.skip();
    if (p.peekWord() === "xref") {
      p.i += 4;
      for (;;) {
        p.skip();
        const w = p.peekWord();
        if (w === "trailer") {
          p.i += 7;
          break;
        }
        const m = /^(\d+)\s+(\d+)/.exec(this.src.slice(p.i, p.i + 40));
        if (!m) throw new PdfSyntaxError(`bad xref subsection at ${p.i}`);
        p.i += m[0].length;
        const startNum = Number(m[1]);
        const count = Number(m[2]);
        for (let k = 0; k < count; k++) {
          p.skip();
          const e = /^(\d{1,10})\s+(\d{1,5})\s+([nf])/.exec(this.src.slice(p.i, p.i + 30));
          if (!e) throw new PdfSyntaxError(`bad xref entry at ${p.i}`);
          p.i += e[0].length;
          this.setEntry(startNum + k, e[3] === "n" ? { t: 1, off: Number(e[1]), gen: Number(e[2]) } : { t: 0 });
        }
      }
      const trailer = p.value();
      // hybrid file: the xref stream adds entries that the table leaves out
      const xs = get(trailer, "XRefStm");
      if (xs && xs.k === "num") this.readSection(xs.v);
      return { trailer, isStream: false };
    }
    // xref stream
    const obj = this.parseIndirectAt(off);
    const d = obj.value;
    if (!obj.stream || get(d, "Type")?.k !== "name") throw new PdfSyntaxError(`no xref at ${off}`);
    const data = decodeStream(d, obj.stream);
    const w = get(d, "W");
    if (!w || w.k !== "arr") throw new PdfSyntaxError("xref stream without /W");
    const W = w.items.map((x) => (x.k === "num" ? x.v : 0));
    const size = get(d, "Size");
    const idx = get(d, "Index");
    const ranges: number[] = idx && idx.k === "arr" ? idx.items.map((x) => (x.k === "num" ? x.v : 0)) : [0, size && size.k === "num" ? size.v : 0];
    const rowLen = W[0] + W[1] + W[2];
    let pos = 0;
    const field = (n: number, dflt: number) => {
      if (n === 0) return dflt;
      let v = 0;
      for (let k = 0; k < n; k++) v = v * 256 + data[pos++];
      return v;
    };
    for (let r = 0; r + 1 < ranges.length; r += 2) {
      for (let k = 0; k < ranges[r + 1]; k++) {
        if (pos + rowLen > data.length) break;
        const type = field(W[0], 1);
        const f2 = field(W[1], 0);
        const f3 = field(W[2], 0);
        const num = ranges[r] + k;
        if (type === 1) this.setEntry(num, { t: 1, off: f2, gen: f3 });
        else if (type === 2) this.setEntry(num, { t: 2, stm: f2, idx: f3 });
        else if (type === 0) this.setEntry(num, { t: 0 });
      }
    }
    return { trailer: d, isStream: true };
  }

  /** Parse `num gen obj <value> [stream ... endstream]` at a byte offset. */
  private parseIndirectAt(off: number): PdfObject {
    const p = new Parser(this.src, off);
    p.skip();
    const head = /^(\d+)\s+(\d+)\s+obj/.exec(this.src.slice(p.i, p.i + 40));
    if (!head) throw new PdfSyntaxError(`no object at ${off}`);
    p.i += head[0].length;
    const value = p.value();
    p.skip();
    if (value.k === "dict" && p.peekWord() === "stream") {
      let s = p.i + 6;
      if (this.src[s] === "\r") s++;
      if (this.src[s] === "\n") s++;
      const len = get(value, "Length");
      let n = -1;
      if (len?.k === "num") n = len.v;
      else if (len?.k === "ref") {
        const l = this.object(len.num);
        if (l?.value.k === "num") n = l.value.v;
      }
      if (n < 0 || this.src.slice(s + n, s + n + 30).search(/^\s*endstream/) < 0) {
        const e = this.src.indexOf("endstream", s);
        if (e < 0) throw new PdfSyntaxError("unterminated stream");
        n = e - s;
        while (n > 0 && (this.src[s + n - 1] === "\n" || this.src[s + n - 1] === "\r")) n--;
      }
      return { value, src: this.src, stream: this.bytes.subarray(s, s + n) };
    }
    return { value, src: this.src };
  }

  /** The object with this number (null when free or missing). */
  object(num: number): PdfObject | null {
    const e = this.xref.get(num);
    if (!e || e.t === 0) return null;
    if (e.t === 1) return this.parseIndirectAt(e.off);
    let stm = this.objStms.get(e.stm);
    if (!stm) {
      const o = this.object(e.stm);
      if (!o?.stream) throw new PdfSyntaxError(`object stream ${e.stm} missing`);
      const src = latin1(decodeStream(o.value, o.stream));
      const n = get(o.value, "N");
      const first = get(o.value, "First");
      const p = new Parser(src, 0);
      const offsets = new Map<number, number>();
      for (let k = 0; k < (n?.k === "num" ? n.v : 0); k++) {
        const a = p.value();
        const b = p.value();
        if (a.k === "num" && b.k === "num" && first?.k === "num") offsets.set(a.v, first.v + b.v);
      }
      stm = { src, offsets };
      this.objStms.set(e.stm, stm);
    }
    const at = stm.offsets.get(num);
    if (at === undefined) return null;
    return { value: new Parser(stm.src, at).value(), src: stm.src };
  }

  /** Resolve a reference (other values are returned as they are, with the given source text). */
  resolve(v: Spanned | undefined, src: string): { value: Spanned; src: string } | null {
    if (!v) return null;
    if (v.k !== "ref") return { value: v, src };
    const o = this.object(v.num);
    return o ? { value: o.value, src: o.src } : null;
  }

  get size(): number {
    const s = get(this.trailer, "Size");
    return Math.max(s?.k === "num" ? s.v : 0, ...[...this.xref.keys()].map((k) => k + 1));
  }

  get rootRef(): { num: number; gen: number } {
    const r = get(this.trailer, "Root");
    if (!r || r.k !== "ref") throw new PdfSyntaxError("trailer without /Root");
    return { num: r.num, gen: r.gen };
  }

  pageCount(): number {
    const root = this.object(this.rootRef.num);
    const pages = root && this.resolve(get(root.value, "Pages"), root.src);
    const c = pages && get(pages.value, "Count");
    return c?.k === "num" ? c.v : 0;
  }

  /** All entries of the /EmbeddedFiles name tree: key (bytes as latin1) -> value text (a reference or a direct object). */
  embeddedFiles(): { key: string; valueText: string }[] {
    const root = this.object(this.rootRef.num);
    if (!root) return [];
    const names = this.resolve(get(root.value, "Names"), root.src);
    const tree = names && this.resolve(get(names.value, "EmbeddedFiles"), names.src);
    const out: { key: string; valueText: string }[] = [];
    const seen = new Set<string>();
    const walk = (node: { value: Spanned; src: string } | null, depth: number) => {
      if (!node || depth > 32) return;
      const arr = get(node.value, "Names");
      if (arr?.k === "arr") {
        for (let i = 0; i + 1 < arr.items.length; i += 2) {
          const k = arr.items[i];
          const v = arr.items[i + 1];
          if (k.k !== "str" || seen.has(k.v)) continue;
          seen.add(k.v);
          out.push({ key: k.v, valueText: node.src.slice(v.start, v.end) });
        }
      }
      const kids = get(node.value, "Kids");
      if (kids?.k === "arr") for (const kid of kids.items) walk(this.resolve(kid, node.src), depth + 1);
    };
    walk(tree, 0);
    return out;
  }

  /** Decoded content of an embedded file given the text of its name-tree value (a file specification). */
  embeddedContent(valueText: string): Uint8Array | null {
    const v = new Parser(valueText).value();
    const fs = this.resolve(v, valueText);
    const ef = fs && this.resolve(get(fs.value, "EF"), fs.src);
    const f = ef && (get(ef.value, "F") ?? get(ef.value, "UF"));
    if (!f || f.k !== "ref") return null;
    const o = this.object(f.num);
    return o?.stream ? decodeStream(o.value, o.stream) : null;
  }
}

// ---------------------------------------------------------------------------
// Writing

/** PDF literal string for latin1 bytes. */
export function pdfString(bytes: string): string {
  return "(" + bytes.replace(/[\\()]/g, (c) => "\\" + c).replace(/\r/g, "\\r").replace(/\n/g, "\\n") + ")";
}

/** PDF name for an ASCII string. */
export function pdfName(s: string): string {
  return "/" + s.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"));
}

/** Replace (or add) the value of `key` in the dictionary `dict` parsed from `src`; returns the new dictionary text. */
export function dictSet(src: string, dict: Spanned, key: string, valueText: string): string {
  const text = src.slice(dict.start, dict.end);
  if (dict.k !== "dict") throw new Error("not a dictionary");
  const e = dict.entries.find((x) => x.key === key);
  if (e) return text.slice(0, e.value.start - dict.start) + valueText + text.slice(e.value.end - dict.start);
  return text.slice(0, text.length - 2) + ` ${pdfName(key)} ${valueText}>>`;
}

export interface EmbedOptions {
  /** MIME type for /Subtype, e.g. application/gzip. */
  mime?: string;
  /** /Desc of the file specification. */
  description?: string;
}

export interface EmbedResult {
  /** The updated file (the input with an incremental update appended), or the input when nothing changed. */
  bytes: Uint8Array;
  changed: boolean;
}

/**
 * Add (or replace) an embedded file `name` with `data` as an incremental update. Other embedded files are kept.
 * When an embedded file of that name with the same content exists, the input is returned unchanged.
 */
export function embedFile(pdf: Uint8Array, name: string, data: Uint8Array, opts: EmbedOptions = {}): EmbedResult {
  const doc = new PdfDocument(pdf);
  const key = Buffer.from(name, "utf8").toString("latin1");
  const existing = doc.embeddedFiles();
  const same = existing.find((e) => e.key === key);
  if (same) {
    const content = doc.embeddedContent(same.valueText);
    if (content && Buffer.from(content).equals(Buffer.from(data))) return { bytes: pdf, changed: false };
  }
  const root = doc.rootRef;
  const catalog = doc.object(root.num);
  if (!catalog || catalog.value.k !== "dict") throw new PdfSyntaxError("catalog missing");

  let next = doc.size;
  const objs: { num: number; gen: number; body: Buffer }[] = [];
  const add = (body: string | Buffer, num = next++, gen = 0) => {
    objs.push({ num, gen, body: typeof body === "string" ? Buffer.from(body, "latin1") : body });
    return num;
  };

  const efNum = next++;
  const mime = opts.mime ? ` /Subtype ${pdfName(opts.mime)}` : "";
  objs.push({
    num: efNum,
    gen: 0,
    body: Buffer.concat([
      Buffer.from(`<</Type /EmbeddedFile${mime} /Length ${data.length} /Params <</Size ${data.length}>>>>\nstream\n`, "latin1"),
      Buffer.from(data),
      Buffer.from("\nendstream", "latin1"),
    ]),
  });
  const desc = opts.description ? ` /Desc ${pdfString(opts.description)}` : "";
  const fsNum = add(`<</Type /Filespec /F ${pdfString(key)} /UF ${pdfString(key)} /EF <</F ${efNum} 0 R>>${desc}>>`);

  const entries = existing.filter((e) => e.key !== key).concat([{ key, valueText: `${fsNum} 0 R` }]);
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const treeNum = add(`<</Names [${entries.map((e) => `${pdfString(e.key)} ${e.valueText}`).join(" ")}]>>`);

  const namesNow = doc.resolve(get(catalog.value, "Names"), catalog.src);
  const namesText =
    namesNow && namesNow.value.k === "dict"
      ? dictSet(namesNow.src, namesNow.value, "EmbeddedFiles", `${treeNum} 0 R`)
      : `<</EmbeddedFiles ${treeNum} 0 R>>`;
  const namesNum = add(namesText);
  add(dictSet(catalog.src, catalog.value, "Names", `${namesNum} 0 R`), root.num, root.gen);

  // body
  const parts: Buffer[] = [];
  let pos = pdf.length;
  const push = (b: Buffer) => {
    parts.push(b);
    pos += b.length;
  };
  const last = pdf[pdf.length - 1];
  if (last !== 0x0a && last !== 0x0d) push(Buffer.from("\n"));
  const offsets = new Map<number, { off: number; gen: number }>();
  for (const o of objs) {
    offsets.set(o.num, { off: pos, gen: o.gen });
    push(Buffer.concat([Buffer.from(`${o.num} ${o.gen} obj\n`), o.body, Buffer.from("\nendobj\n")]));
  }

  const trailerKeys = (size: number) => {
    const t = doc.trailer;
    const keep = ["Root", "Info", "ID"]
      .map((k) => ({ k, v: get(t, k) }))
      .filter((x) => x.v)
      .map((x) => `${pdfName(x.k)} ${doc.src.slice(x.v!.start, x.v!.end)}`);
    return `/Size ${size} ${keep.join(" ")} /Prev ${doc.startxref}`;
  };
  // subsections of consecutive object numbers
  const nums = [...offsets.keys()].sort((a, b) => a - b);
  const xrefStart = pos;
  if (!doc.xrefIsStream) {
    const size = Math.max(doc.size, nums[nums.length - 1] + 1);
    let xr = "xref\n";
    for (const [s, list] of runs(nums)) {
      xr += `${s} ${list.length}\n`;
      for (const n of list) {
        const e = offsets.get(n)!;
        xr += `${String(e.off).padStart(10, "0")} ${String(e.gen).padStart(5, "0")} n\r\n`;
      }
    }
    xr += `trailer\n<<${trailerKeys(size)}>>\nstartxref\n${xrefStart}\n%%EOF\n`;
    push(Buffer.from(xr, "latin1"));
  } else {
    const xnum = next++;
    offsets.set(xnum, { off: xrefStart, gen: 0 });
    nums.push(xnum);
    nums.sort((a, b) => a - b);
    const size = Math.max(doc.size, xnum + 1);
    const rows: number[] = [];
    const index: number[] = [];
    for (const [s, list] of runs(nums)) {
      index.push(s, list.length);
      for (const n of list) {
        const e = offsets.get(n)!;
        rows.push(1, (e.off >>> 24) & 0xff, (e.off >>> 16) & 0xff, (e.off >>> 8) & 0xff, e.off & 0xff, (e.gen >> 8) & 0xff, e.gen & 0xff);
      }
    }
    const bin = Buffer.from(rows);
    const head = `${xnum} 0 obj\n<</Type /XRef ${trailerKeys(size)} /W [1 4 2] /Index [${index.join(" ")}] /Length ${bin.length}>>\nstream\n`;
    push(Buffer.concat([Buffer.from(head, "latin1"), bin, Buffer.from(`\nendstream\nendobj\nstartxref\n${xrefStart}\n%%EOF\n`, "latin1")]));
  }
  return { bytes: new Uint8Array(Buffer.concat([Buffer.from(pdf), ...parts])), changed: true };
}

function runs(sorted: number[]): [number, number[]][] {
  const out: [number, number[]][] = [];
  for (const n of sorted) {
    const cur = out[out.length - 1];
    if (cur && cur[1][cur[1].length - 1] === n - 1) cur[1].push(n);
    else out.push([n, [n]]);
  }
  return out;
}
