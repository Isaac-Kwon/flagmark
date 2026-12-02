// Shared types for the PDF Reviewer core (DOM-free, pure TS).
// Spec references (§) point to docs/INITIAL_PROMPT.md.

/** Line numbering algorithm version written to the header (§4.4). Bump when the algorithm changes. */
export const LINE_ALGO = 1;

/** Only one review per PDF for now; storage keys are (pdfHash, reviewId) (§0). */
export const DEFAULT_REVIEW_ID = "default";

/** One "## Export history" entry (§4.2). */
export interface HistoryEntry {
  /** ISO 8601, minute precision, with offset, e.g. "2026-12-01T14:03+09:00". */
  time: string;
  /** Exporter name; null means "(anonymous)". */
  name: string | null;
  /** First 8 hex chars of the PDF SHA-256 at that time. */
  hash8: string;
  /**
   * Original line text when imported. Hand-edited history lines are kept verbatim
   * on re-export as long as they parsed (§4.2). Undefined for entries created by the app.
   */
  raw?: string;
}

/**
 * Notes keyed by 1-based physical PDF page number. Key 0 (OVERALL_NOTE) holds the overall comment: the note about
 * the PDF as a whole, exported between the header line and the first page (§4.2).
 */
export type PageNotes = Map<number, string>;

/** PageNotes key of the overall comment (about the whole PDF, not one page). Real pages start at 1. */
export const OVERALL_NOTE = 0;

/** Result of parsing a review .md file (§4.2 import). */
export interface ParsedReview {
  /** Raw header lines (everything before the first page boundary). */
  headerLines: string[];
  /** `sha256:<hex>` token from the header (lowercase hex as written), or null. */
  sha256: string | null;
  /** `lineAlgo:<n>` token from the header, or null. */
  lineAlgo: number | null;
  /**
   * Page notes; duplicate page blocks are concatenated in file order (§4.2). Pages beyond the PDF are kept.
   * Never has the OVERALL_NOTE key: the overall comment is in `overall`.
   */
  pages: PageNotes;
  /** Overall comment: header lines after the `# review:` line (all header lines without one), trimmed; "" if none. */
  overall: string;
  /** Export history entries (with `raw` set). */
  history: HistoryEntry[];
}

/** Input for exporting a review (§4.1/§4.2). */
export interface ExportInput {
  /** File name of the currently open PDF (not the imported header value). */
  pdfFileName: string;
  /** Full SHA-256 hex of the currently open PDF. */
  pdfSha256: string;
  /** Page notes; the OVERALL_NOTE key (0), if present, is written as the overall comment under the header. */
  notes: PageNotes;
  /** History carried so far (from import and earlier exports). */
  history: HistoryEntry[];
  /** Reviewer name, or null/empty for anonymous. */
  exporter: string | null;
  /** Export time. */
  now: Date;
  /**
   * Local timezone offset in minutes EAST of UTC (e.g. +540 for KST).
   * Defaults to -now.getTimezoneOffset(). Injected for deterministic tests.
   */
  tzOffsetMinutes?: number;
}

export interface ExportResult {
  text: string;
  /** History after appending/updating this export's entry. */
  history: HistoryEntry[];
}

// ---------------------------------------------------------------------------
// Note block grammar (§4.3)

export interface LineRange {
  start: number;
  end: number;
}

/** Parsed quote head line, e.g. "line 12-18 · area 10,40,90,60 · src ch07.tex:140-147". */
export interface QuoteHead {
  raw: string;
  line?: LineRange;
  /** Percent, integer, origin top-left: [x0, y0, x1, y1]. */
  area?: [number, number, number, number];
  src?: { path: string; start: number; end: number };
  /** All fields in order as written (including unknown ones). */
  fields: string[];
}

/** A fenced code block inside a note (CommonMark fence rules, §4.2). Line indices are 0-based in the note. */
export interface FenceBlock {
  openLine: number;
  /** Closing fence line index, or null when unclosed (runs to end of note). */
  closeLine: number | null;
  /** Fence char (` or ~) and length. */
  char: "`" | "~";
  length: number;
  info: string;
  /** Content lines joined with \n. */
  content: string;
}

/** Quote block = head line + fence starting on the very next line + optional `latex` fence right after (§4.3). */
export interface QuoteBlock {
  headLine: number;
  head: QuoteHead;
  fence: FenceBlock;
  latex?: FenceBlock;
  /** Last line index belonging to the block (closing fence of latex or text fence). */
  endLine: number;
}

/** Comment = quote block + following text until next quote block (§4.3). */
export interface NoteComment {
  quote: QuoteBlock;
  /** Text lines after the block up to the next quote block (trimmed of surrounding blank lines). */
  body: string;
  startLine: number;
  /** Inclusive end line index. */
  endLine: number;
}

export interface NoteStructure {
  lines: string[];
  fences: FenceBlock[];
  quotes: QuoteBlock[];
  /** Text before the first quote block (trimmed). */
  pageComment: string;
  comments: NoteComment[];
  /** True when some fence in the note is not closed (§4.2 warning). */
  hasUnclosedFence: boolean;
}

// ---------------------------------------------------------------------------
// Line numbering (§4.4)

/** A text item as returned by pdf.js getTextContent (subset we rely on). */
export interface TextItemLike {
  str: string;
  /** [a, b, c, d, e, f] */
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

/** Marked-content start/end items (type: "beginMarkedContent" etc.). Keep their index, skip in line computation. */
export interface MarkedContentLike {
  type: string;
  id?: string;
}

export type AnyTextItem = TextItemLike | MarkedContentLike;

/** Viewport at scale 1 (page rotation only). Only `transform` is needed: [a,b,c,d,e,f] mapping PDF -> viewport coords. */
export interface ViewportLike {
  transform: number[];
  width: number;
  height: number;
}

export interface PageLine {
  /** 1-based line number. */
  number: number;
  /** Item indices (into the original items array) in x order, including whitespace-only items. */
  items: number[];
  /** Assembled line text (§4.4 step 7), not NFC-normalized. */
  text: string;
  /** For each item in `items`, the char offset where its str starts within `text`. */
  itemOffsets: number[];
  /** Reference y (viewport coords, top = 0) of the line. */
  y: number;
  /** Bounding box in viewport coords at scale 1. */
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  /**
   * Per item in `items` (same order): horizontal extent of its box and its glyph height, viewport coords at
   * scale 1. Used by extractQuote to tell paragraph breaks from wrapped lines. Optional so hand-built models
   * stay valid; without it extractQuote keeps every line break.
   */
  itemX0?: number[];
  itemX1?: number[];
  itemH?: number[];
}

export interface PageLines {
  lines: PageLine[];
  /** item index -> 0-based index into `lines`, or -1 (marked content / unassigned). */
  lineOfItem: Int32Array;
}

/** A position in the text layer: item index + char offset within item.str. */
export interface TextPos {
  item: number;
  offset: number;
}

export interface QuoteExtract {
  lines: LineRange;
  /**
   * Quote text (§4.5): each line trimmed and NFC; lines the PDF merely wrapped are joined with a space, real
   * breaks (new paragraph, heading, list item, display block) stay \n.
   */
  text: string;
}
