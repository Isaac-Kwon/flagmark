/// <reference types="node" />
// Node loader for pdf.js used by the core tests: returns per-page { items, viewport } exactly as the web
// app feeds them into computePageLines (getTextContent(TEXT_CONTENT_PARAMS), getViewport({ scale: 1 })).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { TEXT_CONTENT_PARAMS } from "../../src/lines";
import type { AnyTextItem, ViewportLike } from "../../src/types";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const PDFJS_DIR = path.join(REPO_ROOT, "node_modules", "pdfjs-dist");

export interface LoadedPage {
  pageNumber: number;
  items: AnyTextItem[];
  viewport: ViewportLike;
}

/** Load every page of a PDF file and return its text items + scale-1 viewport. */
export async function loadPdfPages(file: string): Promise<LoadedPage[]> {
  const data = new Uint8Array(fs.readFileSync(file));
  // In Node, pdf.js reads these "URLs" with fs, so plain paths with a trailing separator work.
  const task = getDocument({
    data,
    standardFontDataUrl: PDFJS_DIR + "/standard_fonts/",
    cMapUrl: PDFJS_DIR + "/cmaps/",
    cMapPacked: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages: LoadedPage[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent(TEXT_CONTENT_PARAMS);
      const vp = page.getViewport({ scale: 1 });
      pages.push({
        pageNumber: n,
        items: tc.items as unknown as AnyTextItem[],
        viewport: { transform: [...vp.transform], width: vp.width, height: vp.height },
      });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/**
 * Simulate a text-layer selection of `sentence`: find it in the items' strings in index (DOM) order,
 * ignoring whitespace and comparing NFKC forms (ligatures), and return the (item, offset) of its first
 * char and just after its last.
 * `sentence` may be "<start phrase> … <end phrase>" when the text is not contiguous in item order.
 */
export function findSelection(
  items: AnyTextItem[],
  sentence: string,
): { start: { item: number; offset: number }; end: { item: number; offset: number } } | null {
  let flat = "";
  const map: { item: number; offset: number }[] = [];
  items.forEach((it, i) => {
    const str = (it as { str?: unknown }).str;
    if (typeof str !== "string") return;
    for (let k = 0; k < str.length; k++) {
      for (const ch of str[k].normalize("NFKC")) {
        if (/\s/.test(ch)) continue;
        flat += ch;
        map.push({ item: i, offset: k });
      }
    }
  });
  // "<start phrase> … <end phrase>" selects from the start phrase to the end of the next end phrase.
  const [a, b] = sentence.split(" … ").map((t) => t.normalize("NFKC").replace(/\s+/g, ""));
  const at = a ? flat.indexOf(a) : -1;
  if (at < 0) return null;
  let endAt = at + a.length;
  if (b !== undefined) {
    const bt = flat.indexOf(b, endAt);
    if (!b || bt < 0) return null;
    endAt = bt + b.length;
  }
  const last = map[endAt - 1];
  return { start: map[at], end: { item: last.item, offset: last.offset + 1 } };
}
