// Recall on the PDF side (§8.1), installed by the PdfViewerController once its pages exist.
//   * card -> PDF: "highlight" requests scroll to the quote and draw a temporary overlay over the matching
//     text items (recall/match.ts); the overlay is re-applied after pdf.js re-renders the page.
//   * PDF -> card: persistent margin markers next to every quoted line range of the current document's notes,
//     recomputed (debounced) whenever the notes change. Clicking one sends a "reveal" request to the Notes pane.
// Nothing is stored: positions are re-parsed from the note text every time.
import { effect } from "@preact/signals";
import { parseNote, type AnyTextItem, type PageLines, type ViewportLike } from "@pdf-reviewer/core";
import { notes, pdfViewingPage } from "../app/state";
import { t } from "../app/i18n";
import { getPageLines, lineCacheDoc } from "../pdf/lineCache";
import { isSmallTouchDevice } from "../pdf/pdfjs";
import { onRecall, sendRecall, type RecallMsg } from "./bus";
import { locateQuote, markerPlacement, unionRect, type Rect } from "./match";
import "./recall.css";

/** What the recall code needs from the viewer (kept narrow to avoid a hard dependency on viewer.ts). */
export interface RecallViewer {
  readonly pageDecorators: Set<(pageDiv: HTMLDivElement, page: number) => void>;
  readonly container: HTMLElement;
  readonly pagesCount: number;
  getPageDiv(page: number): HTMLDivElement | null;
  scrollToPagePoint(page: number, yFrac: number): void;
}

export const HIGHLIGHT_MS = 5000;
export const MARKER_DEBOUNCE_MS = 300;
/** Marker geometry in scale-1 page units (PDF points). */
const MARKER_W = 5;
const MARKER_GAP = 6;
/** Keep left markers right of the line number overlay (26 units wide, pdf.css .prLineNums). */
const MARKER_MIN_LEFT = 28;

const HL_CLASS = "prRecallHl";
const MARKS_CLASS = "prRecallMarks";

interface PageBox {
  width: number;
  height: number;
}

interface Highlight {
  page: number;
  box: PageBox;
  rects: Rect[];
  fallback: boolean;
}

interface MarkerSpec {
  headLine: number;
  head: string;
  lines: string;
  rect: Rect;
}

const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;

function placeBox(el: HTMLElement, r: Rect, box: PageBox): void {
  el.style.left = pct(r.x0, box.width);
  el.style.top = pct(r.top, box.height);
  el.style.width = pct(Math.max(0, r.x1 - r.x0), box.width);
  el.style.height = pct(Math.max(0, r.bottom - r.top), box.height);
}

function areaRect(area: [number, number, number, number], box: PageBox): Rect {
  const [x0, y0, x1, y1] = area;
  return {
    x0: (Math.min(x0, x1) / 100) * box.width,
    x1: (Math.max(x0, x1) / 100) * box.width,
    top: (Math.min(y0, y1) / 100) * box.height,
    bottom: (Math.max(y0, y1) / 100) * box.height,
  };
}

/** Where a quote sits on its page: matched item boxes, else the line range, else its area box. */
export function quoteRects(
  entry: { pageLines: PageLines; items: AnyTextItem[]; viewport: ViewportLike },
  q: { lines?: { start: number; end: number }; area?: [number, number, number, number]; text: string },
): { rects: Rect[]; fallback: boolean } {
  const box = { width: entry.viewport.width, height: entry.viewport.height };
  if (q.lines) {
    const loc = locateQuote(entry.pageLines, entry.items, entry.viewport, q.lines, q.text);
    if (loc.rects.length > 0) return { rects: loc.rects, fallback: loc.fallback };
  }
  if (q.area) return { rects: [areaRect(q.area, box)], fallback: false };
  return { rects: [], fallback: true };
}

export function installPdfRecall(v: RecallViewer): () => void {
  const disposers: Array<() => void> = [];
  let hl: Highlight | null = null;
  let hlTimer: ReturnType<typeof setTimeout> | undefined;
  let hlSeq = 0;

  // ---- card -> PDF highlight --------------------------------------------------------------------
  const renderHighlight = (div: HTMLDivElement, page: number) => {
    div.querySelector(`:scope > .${HL_CLASS}`)?.remove();
    if (!hl || hl.page !== page) return;
    const layer = document.createElement("div");
    layer.className = hl.fallback ? `${HL_CLASS} ${HL_CLASS}--line` : HL_CLASS;
    layer.setAttribute("aria-hidden", "true");
    for (const r of hl.rects) {
      const el = document.createElement("div");
      el.className = `${HL_CLASS}-rect`;
      placeBox(el, r, hl.box);
      layer.append(el);
    }
    div.append(layer);
  };

  const clearHighlight = () => {
    clearTimeout(hlTimer);
    const old = hl;
    hl = null;
    if (old) {
      const div = v.getPageDiv(old.page);
      if (div) renderHighlight(div, old.page);
    }
  };

  const onHighlight = async (m: Extract<RecallMsg, { kind: "highlight" }>) => {
    const seq = ++hlSeq;
    clearHighlight();
    if (m.page < 1 || m.page > v.pagesCount) return;
    v.scrollToPagePoint(m.page, 0);
    if (pdfViewingPage.peek() !== null) pdfViewingPage.value = null;
    let entry;
    try {
      entry = await getPageLines(m.page);
    } catch {
      return; // no line model (document closed / no text)
    }
    if (seq !== hlSeq) return;
    const box = { width: entry.viewport.width, height: entry.viewport.height };
    const { rects, fallback } = quoteRects(entry, m);
    if (rects.length === 0) return;
    hl = { page: m.page, box, rects, fallback };
    const u = unionRect(rects)!;
    v.scrollToPagePoint(m.page, u.top / box.height);
    const div = v.getPageDiv(m.page);
    if (div) renderHighlight(div, m.page);
    hlTimer = setTimeout(() => seq === hlSeq && clearHighlight(), HIGHLIGHT_MS);
  };

  disposers.push(onRecall("highlight", (m) => void onHighlight(m)));
  v.pageDecorators.add(renderHighlight);
  disposers.push(() => v.pageDecorators.delete(renderHighlight));
  // "Cleared on the next click" in the PDF (markers start a new request anyway).
  const onDown = () => hl && clearHighlight();
  v.container.addEventListener("pointerdown", onDown);
  disposers.push(() => v.container.removeEventListener("pointerdown", onDown));

  // ---- PDF -> card margin markers ---------------------------------------------------------------
  if (!isSmallTouchDevice()) {
    let markers = new Map<number, { box: PageBox; specs: MarkerSpec[] }>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gen = 0;

    const renderMarkers = (div: HTMLDivElement, page: number) => {
      div.querySelector(`:scope > .${MARKS_CLASS}`)?.remove();
      const m = markers.get(page);
      if (!m || m.specs.length === 0) return;
      const layer = document.createElement("div");
      layer.className = MARKS_CLASS;
      for (const s of m.specs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "prRecallMark";
        b.dataset.page = String(page);
        b.dataset.headLine = String(s.headLine);
        const label = t("recall.marker", "Go to the note for {lines}", { lines: s.lines });
        b.title = label;
        b.setAttribute("aria-label", label);
        placeBox(b, s.rect, m.box);
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          sendRecall({ kind: "reveal", page, headLine: s.headLine, head: s.head });
        });
        layer.append(b);
      }
      div.append(layer);
    };

    const compute = async () => {
      const my = ++gen;
      const next = new Map<number, { box: PageBox; specs: MarkerSpec[] }>();
      const n = v.pagesCount;
      for (const [page, text] of notes.peek()) {
        if (page < 1 || page > n || (!text.includes("`") && !text.includes("~"))) continue;
        let st;
        try {
          st = parseNote(text);
        } catch {
          continue;
        }
        const qs = st.quotes.filter((q) => q.head.line || q.head.area);
        if (qs.length === 0) continue;
        let entry;
        try {
          entry = await getPageLines(page);
        } catch {
          continue;
        }
        if (my !== gen) return;
        const box = { width: entry.viewport.width, height: entry.viewport.height };
        const all = unionRect(entry.pageLines.lines.map((l) => ({ x0: l.x0, x1: l.x1, top: l.top, bottom: l.bottom })));
        const specs: MarkerSpec[] = [];
        for (const q of qs) {
          const { rects } = quoteRects(entry, { lines: q.head.line, area: q.head.area, text: q.fence.content });
          const u = unionRect(rects);
          if (!u) continue;
          const textBox = all ?? u;
          const place = markerPlacement(u, textBox, box.width, MARKER_W, MARKER_GAP, MARKER_MIN_LEFT);
          specs.push({
            headLine: q.headLine,
            head: q.head.raw,
            lines: q.head.fields[0],
            rect: { x0: place.x, x1: place.x + MARKER_W, top: u.top, bottom: Math.max(u.bottom, u.top + 4) },
          });
        }
        if (specs.length) next.set(page, { box, specs });
      }
      if (my !== gen) return;
      const old = markers;
      markers = next;
      for (const p of new Set([...old.keys(), ...next.keys()])) {
        const div = v.getPageDiv(p);
        if (div) renderMarkers(div, p);
      }
    };

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void compute(), MARKER_DEBOUNCE_MS);
    };
    disposers.push(
      effect(() => {
        notes.value;
        lineCacheDoc.value;
        schedule();
      }),
    );
    v.pageDecorators.add(renderMarkers);
    disposers.push(() => {
      gen++;
      clearTimeout(timer);
      v.pageDecorators.delete(renderMarkers);
    });
  }

  return () => {
    hlSeq++;
    clearTimeout(hlTimer);
    for (const d of disposers.splice(0)) d();
  };
}
