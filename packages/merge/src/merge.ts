// .tex merge planning (§10.4): pure functions over an in-memory file set (no fs, no git).
import { authorsFromHistory, commentId, firstHistoryName, parseNote, parseReview } from "@pdf-reviewer/core";
import type { ParsedReview } from "@pdf-reviewer/core";
import { SubstringMatcher } from "@pdf-reviewer/core";
import type { MatchSpan } from "@pdf-reviewer/core";
import { buildGraph, dirName, joinPath, normPath, relPath } from "./graph";
import type { Graph } from "./graph";
import { normalizeTex, quoteNeedles, WILD } from "./normalize";
import type { Norm } from "./normalize";
import { sha256Hex } from "./sha256";
import { fileStartContexts, loadsReviewable, markAllowed, scanContext } from "./mark";
import type { TexContext } from "./mark";

// ---------------------------------------------------------------------------
// Types

/** One file of the source set. `text` is the decoded text and may start with a BOM (U+FEFF). */
export interface SourceFile {
  text: string;
  /** false when the file is not valid UTF-8 (searched leniently, never written). Default true. */
  writable?: boolean;
}

/** Keys are normalized posix-style paths (see normPath). */
export type FileSet = Map<string, SourceFile>;

export interface MergeOptions {
  /** Main .tex path (key in the file set). */
  main: string;
  /** Override the date in the block header (YYYY-MM-DD); default = last history entry date. */
  date?: string;
  /**
   * Add a `\reviewmark{<id>}%` line after each inserted block (L3, needs reviewable.sty in the main file), where the
   * environment stack allows it (document body, itemize/enumerate/description; not inside braces or math).
   */
  mark?: boolean;
}

export type PlaceHow = "src" | "search" | "order";

export interface PlacedItem {
  id: string;
  page: number;
  file: string;
  /** 1-based line the block is (or was) inserted above. */
  line: number;
  how: PlaceHow;
  /** With `mark`: true when a mark line was added, else the reason why not. */
  mark?: true | string;
}

export interface Candidate {
  file: string;
  /** 1-based. */
  line: number;
}

export interface UnplacedItem {
  id: string;
  page: number;
  reason: string;
  quote: string;
  candidates: Candidate[];
}

export interface MergeReport {
  placed: PlacedItem[];
  replaced: PlacedItem[];
  skipped: PlacedItem[];
  unplaced: UnplacedItem[];
  warnings: string[];
  /** Files of the source graph, in order. */
  files: string[];
}

export interface FileEdit {
  path: string;
  original: string;
  updated: string;
}

export interface MergePlan {
  edits: FileEdit[];
  report: MergeReport;
}

export interface RemoveReport {
  removed: { id: string; file: string; line: number }[];
  /** Requested ids that had no block. */
  notFound: string[];
}

export interface RemovePlan {
  edits: FileEdit[];
  report: RemoveReport;
}

// ---------------------------------------------------------------------------
// Review blocks in .tex files

const START_RE = /^[ \t]*% >>> review (\S+)(?: (\S+))?[ \t]*$/;
const END_RE = /^[ \t]*% <<< review (\S+)[ \t]*$/;
/** Search window around a `src` hint (lines). */
export const SRC_WINDOW = 15;

export interface FoundBlock {
  id: string;
  /** 0-based line indices, inclusive. */
  start: number;
  end: number;
  /** 0-based index of the `\reviewmark{<id>}%` line right after the block, if any (part of the block on removal). */
  mark?: number;
}

const MARK_RE = /^[ \t]*\\reviewmark\{([^{}]*)\}%?[ \t]*$/;

/** The mark line for a comment id. */
export function formatMark(id: string): string {
  return `\\reviewmark{${id}}%`;
}

/** Split into lines that keep their own line ending (LF or CRLF). */
function splitKeep(text: string): string[] {
  return text.length ? (text.match(/[^\n]*\n|[^\n]+$/g) ?? []) : [];
}

function stripEol(line: string): string {
  return line.replace(/\r?\n$/, "");
}

function eolOf(line: string): string | null {
  return /\r\n$/.test(line) ? "\r\n" : /\n$/.test(line) ? "\n" : null;
}

/** Dominant (first seen) line ending of a file, default LF. */
function defaultEol(lines: string[]): string {
  for (const l of lines) {
    const e = eolOf(l);
    if (e) return e;
  }
  return "\n";
}

/** Find review blocks (start marker .. matching end marker). Unterminated starts are ignored. */
export function findBlocks(lines: string[]): FoundBlock[] {
  const blocks: FoundBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = START_RE.exec(stripEol(lines[i]));
    if (!m) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const t = stripEol(lines[j]);
      if (START_RE.test(t)) break;
      const e = END_RE.exec(t);
      if (e) {
        if (e[1] === m[1]) {
          const b: FoundBlock = { id: m[1], start: i, end: j };
          const mk = j + 1 < lines.length ? MARK_RE.exec(stripEol(lines[j + 1])) : null;
          if (mk && mk[1] === m[1]) b.mark = j + 1;
          blocks.push(b);
          i = b.mark ?? j;
        }
        break;
      }
    }
  }
  return blocks;
}

/** Block lines (without line endings). */
export function formatBlock(id: string, date: string | null, quote: string, body: string): string[] {
  const out = [`% >>> review ${id}${date ? " " + date : ""}`];
  for (const l of quote.replace(/\r\n?/g, "\n").split("\n")) out.push(`% > ${l}`.trimEnd());
  if (body.trim() !== "") {
    for (const l of body.replace(/\r\n?/g, "\n").split("\n")) {
      // A comment line must never look like a marker.
      const safe = /^(>>>|<<<) review/.test(l) ? " " + l : l;
      out.push(`% ${safe}`.trimEnd());
    }
  }
  out.push(`% <<< review ${id}`);
  return out;
}

/** Block content without the header line (the header carries the date, which does not count as content). */
function blockContent(lines: string[]): string {
  return lines.slice(1).map((l) => l.trimEnd()).join("\n");
}

// ---------------------------------------------------------------------------
// Environments that must not receive a comment in their middle

const VERB_BEGIN_RE = /\\begin\{([A-Za-z]*verbatim\*?|lstlisting\*?|minted\*?|alltt|tcblisting|spverbatim)\}/;

/** For each line: the 0-based line of the enclosing verbatim-like `\begin`, or -1. */
function verbatimStarts(lines: string[]): number[] {
  const res = new Array<number>(lines.length).fill(-1);
  let open: { env: string; start: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const text = stripEol(lines[i]);
    if (open) {
      res[i] = open.start;
      if (text.includes(`\\end{${open.env}}`)) open = null;
      continue;
    }
    const code = text.replace(/(^|[^\\])%.*$/, "$1");
    const m = VERB_BEGIN_RE.exec(code);
    if (m && !code.includes(`\\end{${m[1]}}`)) open = { env: m[1], start: i };
  }
  return res;
}

// ---------------------------------------------------------------------------
// Haystack: normalized text of the graph in document order

interface Chunk {
  hayStart: number;
  file: string;
  /** Index range [charStart, charStart + len) in the file's Norm. */
  charStart: number;
  len: number;
}

const SEP = "\u0001";

/** A match span together with the needle that produced it. */
type Hit = MatchSpan & { needle: string };

class Haystack {
  text = "";
  readonly chunks: Chunk[] = [];

  constructor(parts: { file: string; charStart: number; charEnd: number }[], norms: Map<string, Norm>) {
    const texts: string[] = [];
    let at = 0;
    for (const p of parts) {
      const norm = norms.get(p.file)!;
      texts.push(norm.text.slice(p.charStart, p.charEnd));
      this.chunks.push({ hayStart: at, file: p.file, charStart: p.charStart, len: p.charEnd - p.charStart });
      at += p.charEnd - p.charStart + 1;
    }
    this.text = texts.join(SEP);
  }

  chunkAt(idx: number): Chunk {
    let lo = 0;
    let hi = this.chunks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.chunks[mid].hayStart <= idx) lo = mid;
      else hi = mid - 1;
    }
    return this.chunks[lo];
  }

  /**
   * Start index of a match: the matched part sits `needleOffset` characters into the needle, so the quote starts
   * about that far back (kept inside the chunk). Math/ref differences make that estimate drift, so it is refined
   * by finding the needle's first characters near the estimate.
   */
  startOf(span: Hit): number {
    const chunkStart = this.chunkAt(span.at).hayStart;
    const est = Math.max(span.at - span.needleOffset, chunkStart);
    if (span.needleOffset === 0) return est;
    const probe = span.needle.slice(0, 10);
    if (probe.length < 6) return est;
    let best = -1;
    const from = Math.max(chunkStart, est - 80);
    for (let i = this.text.indexOf(probe, from); i >= 0 && i <= span.at; i = this.text.indexOf(probe, i + 1)) {
      if (best < 0 || Math.abs(i - est) < Math.abs(best - est)) best = i;
    }
    return best >= 0 ? best : est;
  }

  locate(idx: number): { file: string; charIdx: number } {
    const c = this.chunkAt(idx);
    return { file: c.file, charIdx: c.charStart + Math.min(idx - c.hayStart, Math.max(0, c.len - 1)) };
  }
}

function lowerBound(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------------------
// planMerge

interface Item {
  id: string;
  page: number;
  /** Position in the review among all comments, page comments included (page, then note order). */
  seq: number;
  /** Sort key for neighbour narrowing: page, then quote line. */
  sortKey: [number, number, number];
  quote: string;
  body: string;
  src?: { path: string; start: number; end: number };
  needles: string[];
  // result
  place?: { file: string; line: number; hayIdx: number; how: PlaceHow };
  candidates?: { file: string; line: number; hayIdx: number }[];
  reason?: string;
}

function isMatchable(needle: string): boolean {
  return needle.replace(new RegExp(`[${WILD} ]`, "g"), "").length >= 3;
}

/** A page comment (text before the first quote of a page, §4.3). */
interface PageComment {
  id: string;
  page: number;
  body: string;
  /** Position in the review among all comments (page comments come before the quotes of their page). */
  seq: number;
}

/** Result of locating every comment of a review in the source graph (shared by planMerge and planCommentsFile). */
interface Located {
  main: string;
  mainDir: string;
  work: Map<string, string>;
  graph: Graph;
  items: Item[];
  pageComments: PageComment[];
  warnings: string[];
}

/**
 * Find the source position of every quote comment (§10.4 placement: src hint, unique search, neighbour order).
 * Returns null when the main file is not in the file set (a warning is added).
 */
function locateComments(parsed: ParsedReview, files: FileSet, mainPath: string, warnings: string[]): Located | null {
  const main = normPath(mainPath);
  const mainDir = dirName(main);

  // Working copies (BOM stripped, NFC; line structure is unchanged by both).
  const work = new Map<string, string>();
  for (const [p, f] of files) work.set(normPath(p), f.text.replace(/^﻿/, "").normalize("NFC"));

  if (!work.has(main)) {
    warnings.push(`main file not found in the file set: ${main}`);
    return null;
  }
  const graph: Graph = buildGraph(work, main);
  for (const mi of graph.missing) warnings.push(`unresolved include in ${relPath(mi.from, mainDir)}: ${mi.target}`);

  // Review items
  const slugName = firstHistoryName(parsed.history);
  const items: Item[] = [];
  const pageComments: PageComment[] = [];
  const pageNums = [...parsed.pages.keys()].sort((a, b) => a - b);
  let order = 0;
  for (const page of pageNums) {
    const st = parseNote(parsed.pages.get(page) ?? "");
    if (st.pageComment.trim() !== "") {
      const id = commentId({ firstHistoryName: slugName, page, kind: "page" });
      pageComments.push({ id, page, body: st.pageComment, seq: order++ });
    }
    st.comments.forEach((c, noteIdx) => {
      const head = c.quote.head;
      const text = c.quote.fence.content;
      const sha6 = sha256Hex(text).slice(0, 6);
      const kind = head.line ? "line" : "area";
      const id = commentId({
        firstHistoryName: slugName,
        page,
        kind,
        lineStart: head.line?.start,
        area: head.area,
        quoteSha6: sha6,
      });
      items.push({
        id,
        page,
        seq: order++,
        sortKey: [page, head.line?.start ?? 0, noteIdx],
        quote: text,
        body: c.body,
        src: head.src,
        needles: quoteNeedles(text),
      });
    });
  }

  // Normalized texts and line tables
  const norms = new Map<string, Norm>();
  const lineStarts = new Map<string, number[]>();
  for (const f of graph.order) {
    const text = work.get(f)!;
    norms.set(f, normalizeTex(text));
    const starts = [0];
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    lineStarts.set(f, starts);
  }
  const lineOf = (file: string, offset: number): number => {
    const starts = lineStarts.get(file)!;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  // Main haystack: segments in document order
  const parts = graph.segments.map((s) => {
    const pos = norms.get(s.file)!.pos;
    return { file: s.file, charStart: lowerBound(pos, s.from), charEnd: lowerBound(pos, s.to) };
  });
  const hay = new Haystack(parts, norms);
  const matcher = new SubstringMatcher(hay.text);
  matcher.prepare(items.flatMap((it) => it.needles));

  const globalIdx = (file: string, charIdx: number): number => {
    for (const c of hay.chunks) {
      if (c.file === file && charIdx >= c.charStart && charIdx < c.charStart + c.len) return c.hayStart + (charIdx - c.charStart);
    }
    return -1;
  };
  const placementOf = (h: Haystack, span: Hit) => {
    const { file, charIdx } = h.locate(h.startOf(span));
    const pos = norms.get(file)!.pos[charIdx] ?? 0;
    return { file, charIdx, line: lineOf(file, pos) };
  };

  /** Run the needles against a matcher: one unique span, several candidate spans, or nothing. */
  const search = (m: SubstringMatcher, needles: string[]): { unique?: Hit; multi: Hit[] } => {
    let multi: Hit[] = [];
    let unique: Hit | undefined;
    for (const needle of needles) {
      if (!isMatchable(needle)) continue;
      const r = m.match(needle);
      if (r.kind === "exact" || r.kind === "substring") {
        if (!unique || r.span.length > unique.length) unique = { ...r.span, needle };
        if (r.kind === "exact") break;
      } else if (r.candidates.length && !multi.length) multi = r.candidates.map((c) => ({ ...c, needle }));
    }
    return unique ? { unique, multi: [] } : { multi };
  };

  // Resolve src hints to a file of the graph
  const resolveSrc = (path: string): string | null => {
    const p = path.replace(/\\/g, "/");
    const tries = [p, p + ".tex"];
    for (const t of tries) {
      for (const base of [mainDir, ""]) {
        const cand = base ? joinPath(base, t) : normPath(t);
        if (graph.order.includes(cand)) return cand;
      }
    }
    const suffix = graph.order.filter((f) => f.endsWith("/" + normPath(p)) || f.endsWith("/" + normPath(p) + ".tex"));
    return suffix.length === 1 ? suffix[0] : null;
  };

  const fromHay = (h: Haystack, span: Hit, how: PlaceHow): NonNullable<Item["place"]> | null => {
    const { file, charIdx, line } = placementOf(h, span);
    const gi = globalIdx(file, charIdx);
    return { file, line, hayIdx: gi, how };
  };

  // Pass 1: src hint, then unique search
  const pending: Item[] = [];
  for (const it of items) {
    if (!it.needles.some(isMatchable)) {
      it.reason = it.quote.trim() === "" ? "empty quote (area quote without text)" : "quote has no matchable text";
      continue;
    }
    let placed = false;
    if (it.src) {
      const file = resolveSrc(it.src.path);
      if (file) {
        const norm = norms.get(file)!;
        const starts = lineStarts.get(file)!;
        const l0 = Math.min(starts.length - 1, Math.max(0, it.src.start - 1 - SRC_WINDOW));
        const l1 = Math.min(starts.length, it.src.end + SRC_WINDOW); // exclusive line index
        const lo = lowerBound(norm.pos, starts[l0]);
        const hi = l1 >= starts.length ? norm.text.length : lowerBound(norm.pos, starts[l1]);
        if (hi > lo) {
          const wh = new Haystack([{ file, charStart: lo, charEnd: hi }], norms);
          const r = search(new SubstringMatcher(wh.text), it.needles);
          if (r.unique) {
            it.place = fromHay(wh, r.unique, "src")!;
            placed = true;
          }
        }
      }
    }
    if (placed) continue;
    const r = search(matcher, it.needles);
    if (r.unique) {
      it.place = fromHay(hay, r.unique, "search")!;
    } else if (r.multi.length) {
      it.candidates = r.multi.map((s) => {
        const p = placementOf(hay, s);
        return { file: p.file, line: p.line, hayIdx: globalIdx(p.file, p.charIdx) };
      });
      pending.push(it);
    } else {
      it.reason = "quote not found in the source files";
    }
  }

  // Pass 2: narrow ambiguous candidates by the document order of placed neighbours
  const byKey = [...items].sort((a, b) => a.sortKey[0] - b.sortKey[0] || a.sortKey[1] - b.sortKey[1] || a.sortKey[2] - b.sortKey[2]);
  for (let progress = true; progress && pending.length; ) {
    progress = false;
    for (let pi = 0; pi < pending.length; pi++) {
      const it = pending[pi];
      const at = byKey.indexOf(it);
      let lo = -1;
      let hi = Infinity;
      for (let k = at - 1; k >= 0; k--) {
        if (byKey[k].place) {
          lo = byKey[k].place!.hayIdx;
          break;
        }
      }
      for (let k = at + 1; k < byKey.length; k++) {
        if (byKey[k].place) {
          hi = byKey[k].place!.hayIdx;
          break;
        }
      }
      if (lo > hi) continue;
      const left = it.candidates!.filter((c) => c.hayIdx >= lo && c.hayIdx <= hi);
      if (left.length === 1) {
        it.place = { file: left[0].file, line: left[0].line, hayIdx: left[0].hayIdx, how: "order" };
        pending.splice(pi--, 1);
        progress = true;
      } else if (left.length && left.length < it.candidates!.length) {
        it.candidates = left;
      }
    }
  }
  for (const it of pending) it.reason = "ambiguous: the quote matches several places";
  return { main, mainDir, work, graph, items, pageComments, warnings };
}

/** Plan a merge of the review's quote comments into the source graph. Nothing is written. */
export function planMerge(review: string | ParsedReview, files: FileSet, options: MergeOptions): MergePlan {
  const parsed = typeof review === "string" ? parseReview(review) : review;
  const warnings: string[] = [];
  const report: MergeReport = { placed: [], replaced: [], skipped: [], unplaced: [], warnings, files: [] };
  const loc = locateComments(parsed, files, options.main, warnings);
  if (!loc) return { edits: [], report };
  const { main, mainDir, work, graph, items } = loc;
  report.files = graph.order;
  const writable = (p: string) => files.get(p)?.writable !== false;
  for (const pc of loc.pageComments) {
    report.unplaced.push({ id: pc.id, page: pc.page, reason: "page comment (no quote)", quote: "", candidates: [] });
  }

  // Marks need reviewable.sty (otherwise \reviewmark is undefined)
  let mark = options.mark === true;
  if (mark && !loadsReviewable(work.get(main)!)) {
    warnings.push("--mark: the main file does not load the reviewable package (\\usepackage{reviewable}); no marks inserted");
    mark = false;
  }
  let startCtx: Map<string, TexContext> | null = null;
  const lastHist = parsed.history[parsed.history.length - 1];
  const date = options.date ?? (lastHist && /^\d{4}-\d{2}-\d{2}/.test(lastHist.time) ? lastHist.time.slice(0, 10) : null);

  // Phase 3: existing blocks, insertion / replacement
  const fileLines = new Map<string, string[]>();
  const existing = new Map<string, { file: string; block: FoundBlock }>();
  for (const f of graph.order) {
    const lines = splitKeep(files.get(f)!.text.replace(/^﻿/, ""));
    fileLines.set(f, lines);
    for (const b of findBlocks(lines)) if (!existing.has(b.id)) existing.set(b.id, { file: f, block: b });
  }
  const vstarts = new Map<string, number[]>();
  const inserts = new Map<string, Map<number, string[][]>>();
  const replacements = new Map<string, { start: number; end: number; lines: string[] }[]>();
  const seenIds = new Set<string>();

  for (const it of items) {
    if (seenIds.has(it.id)) {
      report.unplaced.push({ id: it.id, page: it.page, reason: "duplicate comment id in the review", quote: it.quote, candidates: [] });
      continue;
    }
    seenIds.add(it.id);
    const block = formatBlock(it.id, date, it.quote, it.body);
    if (!it.place) {
      report.unplaced.push({
        id: it.id,
        page: it.page,
        reason: it.reason ?? "not placed",
        quote: it.quote,
        candidates: (it.candidates ?? []).slice(0, 8).map((c) => ({ file: c.file, line: c.line + 1 })),
      });
      continue;
    }
    let { file, line } = it.place;
    if (!writable(file)) {
      report.unplaced.push({
        id: it.id,
        page: it.page,
        reason: `target file is not valid UTF-8, left untouched: ${relPath(file, mainDir)}`,
        quote: it.quote,
        candidates: [{ file, line: line + 1 }],
      });
      continue;
    }
    const lines = fileLines.get(file)!;
    if (!vstarts.has(file)) vstarts.set(file, verbatimStarts(lines));
    const vs = vstarts.get(file)![line];
    if (vs !== undefined && vs >= 0) line = vs;
    const item: PlacedItem = { id: it.id, page: it.page, file, line: line + 1, how: it.place.how };

    const ex = existing.get(it.id);
    if (ex) {
      const exLines = fileLines.get(ex.file)!;
      const old = exLines.slice(ex.block.start, ex.block.end + 1).map(stripEol);
      item.file = ex.file;
      item.line = ex.block.start + 1;
      if (blockContent(old) === blockContent(block)) {
        report.skipped.push(item);
      } else if (!writable(ex.file)) {
        report.unplaced.push({ id: it.id, page: it.page, reason: "existing block is in a non-UTF-8 file", quote: it.quote, candidates: [] });
      } else {
        const list = replacements.get(ex.file) ?? [];
        list.push({ start: ex.block.start, end: ex.block.end, lines: block });
        replacements.set(ex.file, list);
        report.replaced.push(item);
      }
      continue;
    }
    const byLine = inserts.get(file) ?? new Map<number, string[][]>();
    const list = byLine.get(line) ?? [];
    if (mark) {
      startCtx ??= fileStartContexts(graph, work);
      const raw = lines.slice(0, line).join("");
      const ctx = scanContext(raw, raw.length, startCtx.get(file) ?? { envs: [], depth: 0, math: false });
      if (markAllowed(ctx)) {
        item.mark = true;
        list.push([...block, formatMark(it.id)]);
      } else {
        item.mark = markRefusal(ctx);
        list.push(block);
      }
    } else list.push(block);
    byLine.set(line, list);
    inserts.set(file, byLine);
    report.placed.push(item);
  }

  // Build edits
  const edits: FileEdit[] = [];
  for (const f of graph.order) {
    const ins = inserts.get(f);
    const rep = replacements.get(f);
    if (!ins && !rep) continue;
    const original = files.get(f)!.text;
    const bom = original.startsWith("﻿") ? "﻿" : "";
    const lines = fileLines.get(f)!;
    const dflt = defaultEol(lines);
    const repAt = new Map((rep ?? []).map((r) => [r.start, r]));
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const r = repAt.get(i);
      if (r) {
        const eol = eolOf(lines[i]) ?? dflt;
        for (const l of r.lines) out.push(l + eol);
        i = r.end;
        continue;
      }
      const add = ins?.get(i);
      if (add) {
        const eol = eolOf(lines[i]) ?? dflt;
        for (const b of add) for (const l of b) out.push(l + eol);
      }
      out.push(lines[i]);
    }
    edits.push({ path: f, original, updated: bom + out.join("") });
  }
  report.unplaced.sort((a, b) => a.page - b.page);
  return { edits, report };
}

function markRefusal(ctx: TexContext): string {
  if (!ctx.envs.includes("document")) return "outside the document body";
  if (ctx.math) return "inside math";
  const env = ctx.envs.find((e) => e !== "document" && !["itemize", "enumerate", "description"].includes(e));
  if (env) return `inside ${env}`;
  return "inside a group or command argument";
}

// ---------------------------------------------------------------------------
// Comments file (§10.4a, §10.7): placements for reviewable.sty's `comments=` option; the sources are not changed

export interface CommentsFileOptions {
  /** Main .tex path (key in the file set). Entry paths are written relative to its folder. */
  main: string;
  /** PDF file name for the header (default: from the review's `# review:` header line). */
  pdfName?: string;
}

export interface CommentEntry {
  /** `R1`, `R2`, … in review order (page comments before the quotes of their page). */
  label: string;
  id: string;
  page: number;
  /** Source position relative to the main folder; null when unplaced (and for page comments). */
  file: string | null;
  /** 1-based source line of the quote start; null when unplaced. */
  line: number | null;
  quote: string;
  body: string;
}

export interface CommentsFilePlan {
  /** Content of the comments file (UTF-8, LF). */
  text: string;
  entries: CommentEntry[];
  /** placed / unplaced as for a merge (replaced and skipped stay empty). */
  report: MergeReport;
}

const TEX_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  $: "\\$",
  "&": "\\&",
  "#": "\\#",
  "%": "\\%",
  _: "\\_",
  "^": "\\textasciicircum{}",
  "~": "\\textasciitilde{}",
  "<": "\\textless{}",
  ">": "\\textgreater{}",
  "|": "\\textbar{}",
};

/** Plain text as TeX text: every special character printed literally (OT1-safe); whitespace runs become one space. */
export function texEscape(s: string): string {
  return s
    .replace(/[\s\u0000-\u001f]+/g, " ")
    .trim()
    .replace(/[\\{}$&#%_^~<>|]/g, (c) => TEX_ESCAPES[c]);
}

/** Paragraphs (separated by blank lines) as escaped text joined with `\par`. */
function texParagraphs(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map(texEscape)
    .filter((p) => p !== "")
    .join(" \\par ");
}

/** `# review: <pdf> · …` → `<pdf>`. */
function pdfNameFromHeader(headerLines: string[]): string {
  for (const l of headerLines) {
    const m = /^# review: (.*?)(?: · |$)/.exec(l);
    if (m) return m[1].trim();
  }
  return "";
}

/** The comments file text for `entries` (§10.7 format, version 1). */
export function formatCommentsFile(entries: CommentEntry[], info: { pdfName: string; authors: string[] }): string {
  const out = [
    "% reviewable comments (generated by PDF Reviewer). Safe to edit or delete.",
    "% Shown in the PDF by \\usepackage[comments=<this file>]{reviewable}; remove the option to hide them.",
    `\\ReviewableCommentsFile{1}{${texEscape(info.pdfName)}}{${texEscape(info.authors.join(", "))}}`,
  ];
  for (const e of entries) {
    const line = e.line === null ? "" : String(e.line);
    out.push(
      `\\ReviewableComment{${e.label}}{${e.file === null ? "" : texEscape(e.file)}}{${line}}{${line}}{${e.page}}{${texEscape(e.quote)}}{${texParagraphs(e.body)}}`,
    );
  }
  return out.join("\n") + "\n";
}

/**
 * Locate every comment like planMerge does and describe the result as a comments file for reviewable.sty
 * (`comments=` option). Nothing in the sources changes; unplaced comments are listed without a position.
 */
export function planCommentsFile(review: string | ParsedReview, files: FileSet, options: CommentsFileOptions): CommentsFilePlan {
  const parsed = typeof review === "string" ? parseReview(review) : review;
  const warnings: string[] = [];
  const report: MergeReport = { placed: [], replaced: [], skipped: [], unplaced: [], warnings, files: [] };
  const info = { pdfName: options.pdfName ?? pdfNameFromHeader(parsed.headerLines), authors: authorsFromHistory(parsed.history) };
  const loc = locateComments(parsed, files, options.main, warnings);
  if (!loc) return { text: formatCommentsFile([], info), entries: [], report };
  report.files = loc.graph.order;

  type Row = { seq: number; entry: Omit<CommentEntry, "label"> };
  const rows: Row[] = [];
  for (const pc of loc.pageComments) {
    rows.push({ seq: pc.seq, entry: { id: pc.id, page: pc.page, file: null, line: null, quote: "", body: pc.body } });
    report.unplaced.push({ id: pc.id, page: pc.page, reason: "page comment (no quote)", quote: "", candidates: [] });
  }
  for (const it of loc.items) {
    const placed = it.place && !it.place.file.split("/").includes("..");
    rows.push({
      seq: it.seq,
      entry: {
        id: it.id,
        page: it.page,
        file: placed ? relPath(it.place!.file, loc.mainDir) : null,
        line: placed ? it.place!.line + 1 : null,
        quote: it.quote,
        body: it.body,
      },
    });
    if (placed) report.placed.push({ id: it.id, page: it.page, file: it.place!.file, line: it.place!.line + 1, how: it.place!.how });
    else {
      report.unplaced.push({
        id: it.id,
        page: it.page,
        reason: it.place ? "outside the main file's folder" : (it.reason ?? "not placed"),
        quote: it.quote,
        candidates: (it.candidates ?? []).slice(0, 8).map((c) => ({ file: c.file, line: c.line + 1 })),
      });
    }
  }
  rows.sort((a, b) => a.seq - b.seq);
  const entries = rows.map((r, i) => ({ label: `R${i + 1}`, ...r.entry }));
  report.unplaced.sort((a, b) => a.page - b.page);
  return { text: formatCommentsFile(entries, info), entries, report };
}

// ---------------------------------------------------------------------------
// planRemove

/**
 * Remove review blocks (marker lines and everything between, inclusive). `ids` limits the removal;
 * without it every block goes. With `options.main` only files of the source graph are touched.
 */
export function planRemove(files: FileSet, ids?: string[], options?: { main?: string }): RemovePlan {
  let scope: string[] = [...files.keys()].map(normPath);
  if (options?.main) {
    const work = new Map<string, string>();
    for (const [p, f] of files) work.set(normPath(p), f.text.replace(/^﻿/, "").normalize("NFC"));
    const g = buildGraph(work, normPath(options.main));
    if (g.order.length) scope = g.order;
  }
  const want = ids && ids.length ? new Set(ids) : null;
  const report: RemoveReport = { removed: [], notFound: [] };
  const edits: FileEdit[] = [];
  const found = new Set<string>();
  for (const f of scope) {
    const file = files.get(f);
    if (!file || file.writable === false) continue;
    const bom = file.text.startsWith("﻿") ? "﻿" : "";
    const lines = splitKeep(file.text.replace(/^﻿/, ""));
    const blocks = findBlocks(lines).filter((b) => !want || want.has(b.id));
    if (!blocks.length) continue;
    const drop = new Set<number>();
    for (const b of blocks) {
      for (let i = b.start; i <= (b.mark ?? b.end); i++) drop.add(i);
      report.removed.push({ id: b.id, file: f, line: b.start + 1 });
      found.add(b.id);
    }
    edits.push({ path: f, original: file.text, updated: bom + lines.filter((_, i) => !drop.has(i)).join("") });
  }
  if (want) report.notFound = [...want].filter((id) => !found.has(id));
  return { edits, report };
}

// ---------------------------------------------------------------------------
// Report text

/** Plain-text report, readable by humans and LLMs. Paths are shown relative to `baseDir` when given. */
export function formatReport(report: MergeReport, opts: { baseDir?: string; dryRun?: boolean } = {}): string {
  const rel = (p: string) => (opts.baseDir ? relPath(p, opts.baseDir) : p);
  const out: string[] = [];
  const total = report.placed.length + report.replaced.length + report.skipped.length + report.unplaced.length;
  out.push(
    `${opts.dryRun ? "[dry run] " : ""}Merge report: ${total} comments - placed ${report.placed.length}, replaced ${report.replaced.length}, skipped ${report.skipped.length}, unplaced ${report.unplaced.length}`,
  );
  for (const w of report.warnings) out.push(`warning: ${w}`);
  const list = (title: string, items: PlacedItem[]) => {
    if (!items.length) return;
    out.push("", `${title}:`);
    for (const p of items) {
      const how = p.how === "src" ? "" : `  (${p.how === "order" ? "by document order" : "by text search"})`;
      const mk = p.mark === undefined ? "" : p.mark === true ? "  [mark]" : `  [no mark: ${p.mark}]`;
      out.push(`  ${p.id}  ->  ${rel(p.file)}:${p.line}${how}${mk}`);
    }
  };
  list("Placed", report.placed);
  list("Replaced (comment text changed)", report.replaced);
  list("Skipped (already present, unchanged)", report.skipped);
  if (report.unplaced.length) {
    out.push("", "Unplaced (add these by hand):");
    for (const u of report.unplaced) {
      out.push(`  ${u.id}  [page ${u.page}]  ${u.reason}`);
      if (u.quote) out.push(`    quote: ${JSON.stringify(u.quote.replace(/\s+/g, " ").trim().slice(0, 160))}`);
      if (u.candidates.length) out.push(`    candidates: ${u.candidates.map((c) => `${rel(c.file)}:${c.line}`).join(", ")}`);
    }
  }
  return out.join("\n") + "\n";
}

export function formatRemoveReport(report: RemoveReport, opts: { baseDir?: string; dryRun?: boolean } = {}): string {
  const rel = (p: string) => (opts.baseDir ? relPath(p, opts.baseDir) : p);
  const out = [`${opts.dryRun ? "[dry run] " : ""}Removed ${report.removed.length} review block(s)`];
  for (const r of report.removed) out.push(`  ${r.id}  (${rel(r.file)}:${r.line})`);
  for (const id of report.notFound) out.push(`  not found: ${id}`);
  return out.join("\n") + "\n";
}
