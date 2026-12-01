// Runtime loader for the unbundled pdf.js distribution (§12.3).
// pdf.js is copied to public/pdfjs/<version>/ by scripts/copy-pdfjs.mjs and loaded with a
// dynamic import at runtime; only *types* come from the "pdfjs-dist" package at build time.
import type * as PdfjsLibNS from "pdfjs-dist";
import type * as PdfjsViewerNS from "pdfjs-dist/web/pdf_viewer.mjs";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

export type PdfjsLib = typeof PdfjsLibNS;
export type PdfjsViewer = typeof PdfjsViewerNS;

/** Base URL of the copied pdf.js distribution, with trailing slash. */
export const PDFJS_BASE = `${import.meta.env.BASE_URL}pdfjs/${__PDFJS_VERSION__}/`;

export interface Pdfjs {
  lib: PdfjsLib;
  viewer: PdfjsViewer;
}

let loading: Promise<Pdfjs> | null = null;

let unloading = false;
if (typeof addEventListener === "function") {
  // beforeunload covers reloads/navigations (WebKit cancels in-flight worker/module loads right after it);
  // pagehide covers the rest. A bfcache restore (pageshow) resets the flag.
  addEventListener("beforeunload", () => (unloading = true));
  addEventListener("pagehide", () => (unloading = true));
  addEventListener("pageshow", () => (unloading = false));
}
/** True once the page started to go away; load failures then are cancelled requests, not real errors. */
export const isPageUnloading = (): boolean => unloading;

function loadViewerCss(): void {
  const href = `${PDFJS_BASE}web/pdf_viewer.css`;
  if (document.querySelector(`link[data-pdfjs-css]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.pdfjsCss = "";
  document.head.append(link);
}

/** Load pdf.js + the viewer components once. */
export function loadPdfjs(): Promise<Pdfjs> {
  loading ??= (async () => {
    loadViewerCss();
    const lib = (await import(/* @vite-ignore */ `${PDFJS_BASE}build/pdf.mjs`)) as PdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}build/pdf.worker.mjs`;
    // web/pdf_viewer.mjs destructures its dependencies from globalThis.pdfjsLib at module load.
    (globalThis as unknown as { pdfjsLib: PdfjsLib }).pdfjsLib = lib;
    const viewer = (await import(/* @vite-ignore */ `${PDFJS_BASE}web/pdf_viewer.mjs`)) as PdfjsViewer;
    return { lib, viewer };
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Small touch devices (iPhone class): lower canvas memory (§3). Decided by media queries, not UA (§2.3). */
export function isSmallTouchDevice(): boolean {
  return (
    matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) < 768
  );
}

export function isCoarsePointer(): boolean {
  return matchMedia("(pointer: coarse)").matches;
}

export interface OpenPdfOptions {
  data: Uint8Array;
  /** Called when a password is needed. `incorrect` is true after a wrong attempt. Resolve null to cancel. */
  onPassword: (incorrect: boolean) => Promise<string | null>;
}

export class PdfOpenCancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

/** Open a PDF with the security/offline options from §3. */
export async function openPdf(
  pdfjs: Pdfjs,
  opts: OpenPdfOptions,
): Promise<{ task: PDFDocumentLoadingTask; pdf: PDFDocumentProxy }> {
  const { lib } = pdfjs;
  const task = lib.getDocument({
    data: opts.data,
    cMapUrl: `${PDFJS_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_BASE}standard_fonts/`,
    wasmUrl: `${PDFJS_BASE}wasm/`,
    iccUrl: `${PDFJS_BASE}iccs/`,
    // §3 asks for isEvalSupported:false. pdfjs-dist 6.5.438 no longer has that option nor any
    // eval/new Function code path (grep of build/pdf.mjs and pdf.worker.mjs), and the CSP forbids eval.
    enableXfa: false,
  });
  let cancelled = false;
  task.onPassword = (update: (pw: string) => void, reason: number) => {
    const incorrect = reason === lib.PasswordResponses.INCORRECT_PASSWORD;
    opts.onPassword(incorrect).then((pw) => {
      if (pw === null) {
        cancelled = true;
        void task.destroy();
      } else update(pw);
    });
  };
  try {
    const pdf = await task.promise;
    return { task, pdf };
  } catch (e) {
    if (cancelled) throw new PdfOpenCancelled();
    throw e;
  }
}
