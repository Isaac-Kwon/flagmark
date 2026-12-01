// Per-page line model cache (§4.4). Shared by the PDF pane (quote, line overlay) and later features
// (rematch §4.8, recall §8.1). Text items are fetched with TEXT_CONTENT_PARAMS, which equals what the
// pinned viewer's text layer uses: pdfjs-dist 6.5.438 PDFPageView.#renderTextLayer() calls
// TextLayerBuilder.render() without textContentParams, so it falls back to
// { includeMarkedContent: true, disableNormalization: true } (web/pdf_viewer.mjs, TextLayerBuilder.render).
import { signal } from "@preact/signals";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  TEXT_CONTENT_PARAMS,
  computePageLines,
  type AnyTextItem,
  type PageLines,
  type ViewportLike,
} from "@pdf-reviewer/core";

/** Raw text of one page (no line computation). */
export interface PageText {
  page: number;
  /** Items exactly as returned by page.getTextContent(TEXT_CONTENT_PARAMS) (marked content kept). */
  items: AnyTextItem[];
  /** Viewport at scale 1 (page's own rotation only). */
  viewport: ViewportLike;
  /** True when at least one item has non-whitespace text (§3 pages without text). */
  hasText: boolean;
}

/** Line model of one page (§4.4). */
export interface PageLinesEntry extends PageText {
  pageLines: PageLines;
}

interface ActiveDoc {
  pdf: PDFDocumentProxy;
  sha256: string;
}

/** The document the cache currently serves (set by the PDF pane after load). */
export const lineCacheDoc = signal<{ sha256: string; numPages: number } | null>(null);

let active: ActiveDoc | null = null;
const textCache = new Map<string, Promise<PageText>>();
const linesCache = new Map<string, PageLinesEntry>();

const key = (sha: string, page: number) => `${sha}:${page}`;

/** Called by the PDF pane when a document is loaded (or null when closed). Clears other documents. */
export function setLineCacheDocument(pdf: PDFDocumentProxy | null, sha256: string | null): void {
  if (!pdf || !sha256) {
    active = null;
    textCache.clear();
    linesCache.clear();
    lineCacheDoc.value = null;
    return;
  }
  if (active?.sha256 !== sha256) {
    textCache.clear();
    linesCache.clear();
  }
  active = { pdf, sha256 };
  lineCacheDoc.value = { sha256, numPages: pdf.numPages };
}

function requireDoc(page: number): ActiveDoc {
  if (!active) throw new Error("No PDF document loaded");
  if (!Number.isInteger(page) || page < 1 || page > active.pdf.numPages) {
    throw new RangeError(`Page ${page} out of range 1..${active.pdf.numPages}`);
  }
  return active;
}

/** Text items + scale-1 viewport of a page (cached per sha256+page). */
export function getPageText(page: number): Promise<PageText> {
  let doc: ActiveDoc;
  try {
    doc = requireDoc(page);
  } catch (e) {
    return Promise.reject(e);
  }
  const k = key(doc.sha256, page);
  let p = textCache.get(k);
  if (!p) {
    p = (async () => {
      const pdfPage = await doc.pdf.getPage(page);
      const tc = await pdfPage.getTextContent(TEXT_CONTENT_PARAMS);
      const vp = pdfPage.getViewport({ scale: 1 });
      const items = tc.items as unknown as AnyTextItem[];
      const hasText = items.some((it) => "str" in it && typeof it.str === "string" && it.str.trim() !== "");
      return {
        page,
        items,
        viewport: { transform: [...vp.transform], width: vp.width, height: vp.height },
        hasText,
      };
    })();
    textCache.set(k, p);
    p.catch(() => {
      if (textCache.get(k) === p) textCache.delete(k);
    });
  }
  return p;
}

/**
 * Line model of a page (§4.4), computed with the same items as the text layer.
 * Rejects (and does not cache) when the line computation throws.
 */
export async function getPageLines(page: number): Promise<PageLinesEntry> {
  const doc = requireDoc(page);
  const k = key(doc.sha256, page);
  const hit = linesCache.get(k);
  if (hit) return hit;
  const text = await getPageText(page);
  if (active?.sha256 !== doc.sha256) throw new Error("Document changed");
  const pageLines = computePageLines(text.items, text.viewport);
  const entry: PageLinesEntry = { ...text, pageLines };
  linesCache.set(k, entry);
  return entry;
}

/** Synchronous cache lookup (undefined when not computed yet). */
export function peekPageLines(page: number): PageLinesEntry | undefined {
  return active ? linesCache.get(key(active.sha256, page)) : undefined;
}

/** The loaded pdf.js document, for features that need direct access (e.g. rematch). */
export function getActivePdf(): { pdf: PDFDocumentProxy; sha256: string } | null {
  return active ? { ...active } : null;
}
