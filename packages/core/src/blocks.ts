// Note block grammar (§4.3), quote formatting & insertion (§4.5), ids, slugs (§4.7). OWNER: core-format agent.
import type { NoteStructure, QuoteHead } from "./types";

export const QUOTE_HEAD_RE =
  /^(line \d+(-\d+)?|area \d+,\d+,\d+,\d+)( · (line \d+(-\d+)?|area \d+,\d+,\d+,\d+|src \S+:\d+(-\d+)?|[a-z]+ \S+))*$/;

export function parseQuoteHead(_line: string): QuoteHead | null {
  throw new Error("not implemented");
}

export function parseNote(_note: string): NoteStructure {
  throw new Error("not implemented");
}

export interface QuoteBlockInput {
  lines?: { start: number; end: number };
  area?: [number, number, number, number];
  src?: { path: string; start: number; end: number };
  text: string;
  /** Optional latex source fence content (§10.3). */
  latex?: string;
}

/** Build the quote block text: head line + fence (+ latex fence) + trailing blank line (§4.5). */
export function formatQuoteBlock(_q: QuoteBlockInput): string {
  throw new Error("not implemented");
}

/**
 * Where to insert a quote into `note` given an editor cursor offset (or null = no cursor) (§4.5).
 * Returns the string offset and the full text to insert (with leading newline(s) ensuring one blank line before),
 * plus the cursor offset (relative to note after insertion) to place after insertion.
 */
export function planQuoteInsertion(
  _note: string,
  _cursor: number | null,
  _block: string,
): { offset: number; insert: string; cursorAfter: number } {
  throw new Error("not implemented");
}

/** Reviewer slug (§4.7): keep letters/digits (any script) and '-', spaces and '.' -> '-'. */
export function slugify(_name: string): string {
  throw new Error("not implemented");
}

/** `<pdfname>.review.<slug>.md` or `<pdfname>.review.md` (§4.7). pdfName may include ".pdf". */
export function reviewFileName(_pdfFileName: string, _reviewer: string | null): string {
  throw new Error("not implemented");
}

/** Comment id `<slug>-p<page>-l<start>-<sha6>` / `-page` / `-a<x0>-<y0>` (§4.3). sha256Hex6 computed by caller-supplied hasher. */
export function commentId(_opts: {
  firstHistoryName: string | null;
  page: number;
  kind: "line" | "page" | "area";
  lineStart?: number;
  area?: [number, number, number, number];
  quoteSha6?: string;
}): string {
  throw new Error("not implemented");
}
