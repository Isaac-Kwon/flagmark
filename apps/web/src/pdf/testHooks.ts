// DEV-only test hooks for the PDF pane (never included in production behaviour: imported only
// under import.meta.env.DEV). Used by Playwright scripts.
import { actions, registerActions, type QuoteRequest } from "../app/actions";
import * as state from "../app/state";
import { getPageLines, getPageText } from "./lineCache";
import { lineOverlayEnabled } from "./viewer";

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function installTestHooks(): void {
  const quotes: QuoteRequest[] = [];
  (window as unknown as Record<string, unknown>).__pdfReviewerTest = {
    state,
    actions,
    lineOverlayEnabled,
    getPageLines,
    getPageText,
    quotes,
    /** Open a PDF from a URL or bytes, bypassing the open screen. */
    async openPdf(src: string | ArrayBuffer, fileName = "test.pdf") {
      const buf = typeof src === "string" ? await (await fetch(src)).arrayBuffer() : src;
      state.doc.value = {
        sessionId: crypto.randomUUID(),
        fileName,
        sha256: await sha256Hex(buf),
        blob: new Blob([buf], { type: "application/pdf" }),
        numPages: 0,
      };
    },
    /** Replace insertQuote with a recorder (quotes accumulate in `quotes`). */
    captureQuotes() {
      quotes.length = 0;
      registerActions({ insertQuote: (q: QuoteRequest) => void quotes.push(q) });
    },
  };
}
