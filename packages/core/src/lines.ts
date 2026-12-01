// Line numbering algorithm lineAlgo 1 (§4.4) and quote extraction (§4.5). OWNER: core-lines agent.
import type { AnyTextItem, PageLines, QuoteExtract, TextPos, ViewportLike } from "./types";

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

export function computePageLines(_items: AnyTextItem[], _viewport: ViewportLike): PageLines {
  throw new Error("not implemented");
}

export function extractQuote(_items: AnyTextItem[], _lines: PageLines, _start: TextPos, _end: TextPos): QuoteExtract {
  throw new Error("not implemented");
}
