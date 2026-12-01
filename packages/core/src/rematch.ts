// Re-matching a review against a different PDF edition (§4.8). OWNER: core-lines agent.
//
// Pure functions: the caller supplies the old notes and the new PDF's per-page line texts
// (computePageLines(...) -> pageLineTexts(...)), and gets back a classification per quote block,
// then applies the chosen moves to get new notes.
import { parseNote } from "./blocks";
import type { LineRange, PageNotes } from "./types";

// ---------------------------------------------------------------------------
// Text matching (shared with the .tex merge, §10.4)

/** Minimum length of a unique substring match (§4.8 / §10.4). */
export const MIN_MATCH_LEN = 12;

/**
 * Matching normalization (§4.8 step 2): NFC, every whitespace run (line breaks included) becomes one
 * space, trimmed. Applied to both sides. Line breaks become a space (not nothing) so that a paragraph
 * re-flowed at a different word boundary still matches.
 */
export function normalizeForMatch(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** A match of (part of) the needle in the haystack. */
export interface MatchSpan {
  /** Offset in the haystack where the matched part starts. */
  at: number;
  /** Length of the matched part. */
  length: number;
  /** Offset of the matched part inside the needle (0 for whole-needle matches). */
  needleOffset: number;
}

export type MatchResult =
  /** The whole needle occurs exactly once. */
  | { kind: "exact"; span: MatchSpan }
  /** The whole needle occurs more than once (all occurrences). */
  | { kind: "ambiguous"; candidates: MatchSpan[] }
  /** The whole needle does not occur, but its longest substring of length >= minLen occurring exactly once does. */
  | { kind: "substring"; span: MatchSpan }
  /**
   * No unique match. `candidates` are the occurrences of the longest substring (>= minLen) that occurs at
   * all (several places), for reporting; empty when nothing of length >= minLen occurs.
   */
  | { kind: "none"; candidates: MatchSpan[] };

/** All (overlapping) occurrences of `needle` in `haystack`. */
function occurrences(haystack: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/**
 * Substring matcher over one haystack, reusable for many needles (the k-gram index is built lazily and
 * cached; k = minLen). Inputs are used as given: normalize both sides first (e.g. normalizeForMatch).
 *
 * Rule (§4.8 / §10.4): if the whole needle occurs exactly once, that is the match. Otherwise the longest
 * substring of the needle with length >= minLen that occurs exactly once in the haystack; ties go to
 * the earliest position in the needle.
 */
export class SubstringMatcher {
  private readonly grams = new Map<string, number[]>();

  constructor(
    readonly haystack: string,
    readonly minLen: number = MIN_MATCH_LEN,
  ) {
    if (!(minLen >= 1)) throw new Error("minLen must be >= 1");
  }

  /** Pre-index the k-grams of many needles with a single pass over the haystack. */
  prepare(needles: Iterable<string>): void {
    const k = this.minLen;
    const missing = new Set<string>();
    for (const n of needles) {
      for (let i = 0; i + k <= n.length; i++) {
        const g = n.slice(i, i + k);
        if (!this.grams.has(g)) missing.add(g);
      }
    }
    if (missing.size === 0) return;
    for (const g of missing) this.grams.set(g, []);
    const h = this.haystack;
    for (let p = 0; p + k <= h.length; p++) {
      const g = h.slice(p, p + k);
      if (missing.has(g)) this.grams.get(g)!.push(p);
    }
  }

  /** Longest substring (>= minLen) of `needle` occurring exactly once, or null. */
  longestUnique(needle: string): MatchSpan | null {
    return this.analyze(needle).unique;
  }

  match(needle: string): MatchResult {
    if (!needle) return { kind: "none", candidates: [] };
    const exact = occurrences(this.haystack, needle);
    if (exact.length === 1) return { kind: "exact", span: { at: exact[0], length: needle.length, needleOffset: 0 } };
    if (exact.length > 1) {
      return { kind: "ambiguous", candidates: exact.map((at) => ({ at, length: needle.length, needleOffset: 0 })) };
    }
    const { unique, common } = this.analyze(needle);
    if (unique) return { kind: "substring", span: unique };
    return { kind: "none", candidates: common };
  }

  /**
   * Diagonal run analysis over the k-gram positions. For needle offset i and haystack offset p,
   * run(i, p) = number of consecutive needle k-grams starting at i that match at p, p+1, ...; so
   * needle[i, i + run + k - 1) occurs at p. The substring starting at i of length L occurs at every p
   * with run(i, p) >= L - k + 1. Hence the longest unique substring starting at i has
   * run = top run at i, provided it is strictly larger than the second-best run at i.
   */
  private analyze(needle: string): { unique: MatchSpan | null; common: MatchSpan[] } {
    const k = this.minLen;
    const G = needle.length - k + 1;
    if (G <= 0) return { unique: null, common: [] };
    this.prepare([needle]);
    let unique: MatchSpan | null = null;
    let bestCommon = 0;
    let commonAt: { i: number; runs: Map<number, number> } | null = null;
    let next = new Map<number, number>(); // runs for i + 1, keyed by haystack position
    for (let i = G - 1; i >= 0; i--) {
      const pos = this.grams.get(needle.slice(i, i + k)) ?? [];
      const runs = new Map<number, number>();
      let r1 = 0;
      let r2 = 0;
      let p1 = -1;
      for (const p of pos) {
        const r = 1 + (next.get(p + 1) ?? 0);
        runs.set(p, r);
        if (r > r1) {
          r2 = r1;
          r1 = r;
          p1 = p;
        } else if (r > r2) r2 = r;
      }
      if (r1 > 0 && r1 > r2) {
        const len = r1 + k - 1;
        if (!unique || len >= unique.length) unique = { at: p1, length: len, needleOffset: i };
      }
      if (r1 > 0 && r1 >= bestCommon) {
        bestCommon = r1;
        commonAt = { i, runs };
      }
      next = runs;
    }
    const common: MatchSpan[] = [];
    if (commonAt) {
      const len = bestCommon + k - 1;
      for (const [p, r] of commonAt.runs) {
        if (r >= bestCommon) common.push({ at: p, length: len, needleOffset: commonAt.i });
      }
      common.sort((a, b) => a.at - b.at);
    }
    return { unique, common };
  }
}

/** One-shot convenience wrapper around SubstringMatcher. */
export function matchText(needle: string, haystack: string, minLen: number = MIN_MATCH_LEN): MatchResult {
  return new SubstringMatcher(haystack, minLen).match(needle);
}

// ---------------------------------------------------------------------------
// Note scan (uses the shared §4.3 grammar from blocks.ts)

interface ScannedQuote {
  headLine: number;
  head: string;
  line?: LineRange;
  hasSrc: boolean;
  /** Quote text (content of the text fence). */
  text: string;
}

function scanQuotes(note: string): { lines: string[]; quotes: ScannedQuote[] } {
  const st = parseNote(note);
  return {
    lines: st.lines,
    quotes: st.quotes.map((q) => ({
      headLine: q.headLine,
      head: st.lines[q.headLine],
      line: q.head.line,
      hasSrc: !!q.head.src || q.head.fields.some((f) => f.startsWith("src ")),
      text: q.fence.content,
    })),
  };
}

// ---------------------------------------------------------------------------
// Rematch (§4.8)

export type RematchStatus = "unchanged" | "moved" | "ambiguous" | "notFound";

export interface RematchLocation {
  /** 1-based physical page in the new PDF. */
  page: number;
  /** Line range in the new PDF (§4.4). */
  lines: LineRange;
}

export interface RematchItem {
  /** Page (old notes key) holding the quote. */
  page: number;
  /** 0-based index of the quote block within that page's note. */
  index: number;
  /** The head line as written, e.g. "line 12 · src ch1.tex:40". */
  head: string;
  /** `line` field of the head, if any. */
  oldLines: LineRange | null;
  /** Quote text (fence content). */
  quote: string;
  status: RematchStatus;
  /** How the location was found: whole quote, or longest unique substring (>= 12 chars). */
  matchKind: "exact" | "substring" | null;
  /** Found location (unchanged / moved), the suggestion for "moved". */
  location: RematchLocation | null;
  /** Possible locations for "ambiguous"; for "notFound", places sharing the longest common substring (informational). */
  candidates: RematchLocation[];
  /** The head has a `src` field, which may be stale once the quote moves (§4.8). */
  hasSrc: boolean;
}

interface Corpus {
  text: string;
  /** Per page: [start offset in text, normalized line start offsets (absolute)] */
  pages: { page: number; start: number; end: number; lineStarts: number[]; lineNumbers: number[] }[];
}

/** Concatenate normalized page texts (lines joined by a space, pages separated by U+0000). */
function buildCorpus(pageLineTexts: ReadonlyArray<ReadonlyArray<string>>): Corpus {
  let text = "";
  const pages: Corpus["pages"] = [];
  pageLineTexts.forEach((lineTexts, pi) => {
    if (pi > 0) text += "\u0000";
    const start = text.length;
    const lineStarts: number[] = [];
    const lineNumbers: number[] = [];
    let first = true;
    lineTexts.forEach((lt, li) => {
      const n = normalizeForMatch(lt);
      if (!n) return;
      if (!first) text += " ";
      first = false;
      lineStarts.push(text.length);
      lineNumbers.push(li + 1);
      text += n;
    });
    pages.push({ page: pi + 1, start, end: text.length, lineStarts, lineNumbers });
  });
  return { text, pages };
}

/** Map a haystack span [at, at+len) to a page and line range; null when it spans pages. */
function locate(corpus: Corpus, at: number, len: number): RematchLocation | null {
  const pg = corpus.pages.find((p) => at >= p.start && at < p.end);
  if (!pg || pg.lineStarts.length === 0) return null;
  const endPos = Math.min(at + Math.max(len, 1), pg.end) - 1;
  const lineAt = (pos: number) => {
    let lo = 0;
    let hi = pg.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pg.lineStarts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return pg.lineNumbers[lo];
  };
  return { page: pg.page, lines: { start: lineAt(at), end: lineAt(endPos) } };
}

/**
 * Estimate where the whole quote lies from a partial match: shift by the needle offset and extend to the
 * needle's length, clamped to the matched page.
 */
function locateWhole(corpus: Corpus, span: MatchSpan, needleLen: number): RematchLocation | null {
  const pg = corpus.pages.find((p) => span.at >= p.start && span.at < p.end);
  if (!pg) return null;
  const start = Math.max(pg.start, span.at - span.needleOffset);
  const end = Math.min(pg.end, span.at - span.needleOffset + needleLen);
  return locate(corpus, start, Math.max(1, end - start));
}

function dedupeLocations(locs: (RematchLocation | null)[]): RematchLocation[] {
  const seen = new Set<string>();
  const out: RematchLocation[] = [];
  for (const l of locs) {
    if (!l) continue;
    const key = `${l.page}:${l.lines.start}-${l.lines.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(l);
  }
  return out;
}

/**
 * Classify every quote block of `notes` against the new PDF (§4.8 step 2–3).
 * @param notes old notes (page -> markdown)
 * @param newPageLineTexts new PDF's line texts: index 0 = page 1, each an array of line texts (§4.4)
 */
export function rematchNotes(notes: PageNotes, newPageLineTexts: ReadonlyArray<ReadonlyArray<string>>): RematchItem[] {
  const corpus = buildCorpus(newPageLineTexts);
  const matcher = new SubstringMatcher(corpus.text, MIN_MATCH_LEN);
  const pending: { item: RematchItem; needle: string }[] = [];
  for (const page of [...notes.keys()].sort((a, b) => a - b)) {
    const { quotes } = scanQuotes(notes.get(page) ?? "");
    quotes.forEach((q, index) => {
      const needle = normalizeForMatch(q.text).replace(/\u0000/g, "");
      pending.push({
        needle,
        item: {
          page,
          index,
          head: q.head,
          oldLines: q.line ?? null,
          quote: q.text,
          status: "notFound",
          matchKind: null,
          location: null,
          candidates: [],
          hasSrc: q.hasSrc,
        },
      });
    });
  }
  matcher.prepare(pending.map((p) => p.needle));

  for (const { item, needle } of pending) {
    if (!needle) continue; // e.g. area quote of a text-less page: stays where it is
    const r = matcher.match(needle);
    if (r.kind === "exact" || r.kind === "substring") {
      const loc = r.kind === "exact" ? locate(corpus, r.span.at, r.span.length) : locateWhole(corpus, r.span, needle.length);
      if (!loc) continue;
      item.matchKind = r.kind;
      item.location = loc;
      const same =
        loc.page === item.page &&
        (item.oldLines === null || (item.oldLines.start === loc.lines.start && item.oldLines.end === loc.lines.end));
      item.status = same ? "unchanged" : "moved";
    } else if (r.kind === "ambiguous") {
      item.status = "ambiguous";
      item.candidates = dedupeLocations(r.candidates.map((c) => locate(corpus, c.at, c.length)));
    } else {
      item.candidates = dedupeLocations(r.candidates.map((c) => locateWhole(corpus, c, needle.length)));
    }
  }
  return pending.map((p) => p.item);
}

// ---------------------------------------------------------------------------
// Applying moves

export interface RematchChoice {
  /** Old page of the quote (RematchItem.page). */
  page: number;
  /** Quote index within that page (RematchItem.index). */
  index: number;
  /** Where it goes. */
  to: RematchLocation;
}

/** "[제안 모두 적용]": every `moved` item goes to its suggested location. */
export function suggestedChoices(items: ReadonlyArray<RematchItem>): RematchChoice[] {
  return items
    .filter((it) => it.status === "moved" && it.location)
    .map((it) => ({ page: it.page, index: it.index, to: it.location! }));
}

/** Replace (or, when absent, prepend) the `line` field of a quote head; other fields are kept. */
export function rewriteHeadLine(head: string, lines: LineRange): string {
  const value = lines.end > lines.start ? `line ${lines.start}-${lines.end}` : `line ${lines.start}`;
  const fields = head.split(" · ");
  const k = fields.findIndex((f) => /^line \d+(-\d+)?$/.test(f));
  if (k >= 0) fields[k] = value;
  else fields.unshift(value);
  return fields.join(" · ");
}

interface Segment {
  /** Lines of the segment (a comment: quote block + following text). */
  lines: string[];
  /** Start line used for ordering (from the head's `line` field). */
  sortLine: number | null;
}

interface PageDoc {
  prefix: string[];
  comments: Segment[];
  changed: boolean;
}

function splitPage(note: string): PageDoc {
  const { lines, quotes } = scanQuotes(note);
  if (quotes.length === 0) return { prefix: lines, comments: [], changed: false };
  const comments = quotes.map((q, k) => ({
    lines: lines.slice(q.headLine, k + 1 < quotes.length ? quotes[k + 1].headLine : lines.length),
    sortLine: q.line?.start ?? null,
  }));
  return { prefix: lines.slice(0, quotes[0].headLine), comments, changed: false };
}

function trimBlankEnd(lines: string[]): string[] {
  let n = lines.length;
  while (n > 0 && lines[n - 1].trim() === "") n--;
  return lines.slice(0, n);
}

function endsWithBlank(lines: string[]): boolean {
  return lines.length > 0 && lines[lines.length - 1].trim() === "";
}

/** Rebuild a changed page note; trailing blank lines are dropped (export trims them anyway, §4.2). */
function joinPage(doc: PageDoc): string {
  return trimBlankEnd([...doc.prefix, ...doc.comments.flatMap((c) => c.lines)]).join("\n");
}

/**
 * Apply moves (§4.8 step 3): each chosen comment (quote block + its following text) gets its `line`
 * field rewritten; if the page changes it is removed from the old page and inserted into the new page's
 * note before the first existing quote whose `line` start is greater (i.e. ascending order, after equal
 * ones; quotes without `line` are skipped in the comparison), else appended. A same-page change only
 * rewrites the head in place. Page comments (text before the first quote) never move. Notes of untouched
 * pages are returned byte-identical; changed pages lose trailing blank lines; a page whose note becomes
 * blank is removed from the map.
 * Choices referring to unknown quotes are ignored.
 */
export function applyRematch(notes: PageNotes, choices: ReadonlyArray<RematchChoice>): PageNotes {
  const docs = new Map<number, PageDoc>();
  const getDoc = (page: number) => {
    let d = docs.get(page);
    if (!d) {
      d = notes.has(page) ? splitPage(notes.get(page)!) : { prefix: [], comments: [], changed: false };
      docs.set(page, d);
    }
    return d;
  };

  // Resolve every choice to its segment object first, so that indices refer to the original notes.
  const resolved: { seg: Segment; from: number; to: RematchLocation }[] = [];
  const used = new Set<Segment>();
  for (const c of choices) {
    if (!notes.has(c.page)) continue;
    const seg = getDoc(c.page).comments[c.index];
    if (!seg || used.has(seg)) continue;
    used.add(seg);
    resolved.push({ seg, from: c.page, to: c.to });
  }

  for (const { seg, from, to } of resolved) {
    seg.lines[0] = rewriteHeadLine(seg.lines[0], to.lines);
    seg.sortLine = to.lines.start;
    const src = getDoc(from);
    src.changed = true;
    if (to.page === from) continue;

    // Remove from the old page.
    src.comments.splice(src.comments.indexOf(seg), 1);

    // Insert into the new page in ascending `line` order.
    const dst = getDoc(to.page);
    dst.changed = true;
    if (dst.comments.length === 0 && dst.prefix.every((l) => l.trim() === "")) dst.prefix = [];
    let at = dst.comments.findIndex((c) => c.sortLine !== null && c.sortLine > to.lines.start);
    if (at < 0) at = dst.comments.length;
    const body = trimBlankEnd(seg.lines);
    const prev = at > 0 ? dst.comments[at - 1].lines : dst.prefix;
    // Keep the preceding text separated by one blank line.
    if (prev.length > 0 && !endsWithBlank(prev)) prev.push("");
    seg.lines = at < dst.comments.length ? [...body, ""] : body;
    dst.comments.splice(at, 0, seg);
  }

  const out: PageNotes = new Map();
  for (const [page, note] of notes) {
    const d = docs.get(page);
    out.set(page, d && d.changed ? joinPage(d) : note);
  }
  for (const [page, d] of docs) {
    if (!notes.has(page) && d.changed) out.set(page, joinPage(d));
  }
  for (const [page, note] of [...out]) {
    if (docs.get(page)?.changed && note.trim() === "") out.delete(page);
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}
