// PDF viewer controller: wraps pdf.js PDFViewer + EventBus + PDFLinkService + PDFFindController (§3)
// and implements page sync with the Notes pane (§5, §6), line number overlay and note dot markers (§8).
import { effect, signal } from "@preact/signals";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import type { EventBus, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { currentPage, notesEditorFocused, pagesWithNotes, pdfViewingPage, setCurrentPage } from "../app/state";
import { isSmallTouchDevice, loadPdfjs, openPdf, PDFJS_BASE, type Pdfjs } from "./pdfjs";
import { getPageLines, getPageText, setLineCacheDocument } from "./lineCache";
import { tagTextLayer } from "./selection";
import { isPhone, isTablet } from "../mobile/device";
import { installPdfRecall } from "../recall/pdfRecall";
import { settings } from "../settings/store";
import type { PdfScrollMode, PdfSpreadMode } from "../settings/schema";
import { effectivePdfSpread, spreadRowStart, stepSpread } from "./spread";

/** Line number overlay toggle (§3). Default off on small touch devices (§2.3). */
export const lineOverlayEnabled = signal(!isSmallTouchDevice());

export interface OutlineNode {
  id: string;
  title: string;
  dest: string | unknown[] | null;
  url: string | null;
  bold: boolean;
  italic: boolean;
  children: OutlineNode[];
}

export type FindStatus = "idle" | "pending" | "found" | "notfound" | "wrapped";

export const SCROLL_FOLLOW_DEBOUNCE_MS = 300;
/** Pointer travel (px) up to which a press + release in the PDF still counts as a click on a page. */
const CLICK_SLOP_PX = 5;

interface PageViewLike {
  id: number;
  div: HTMLDivElement;
  textLayer?: { div: HTMLDivElement } | null;
  _textHighlighter?: { textDivs: HTMLElement[] | null } | null;
}

interface LayerEvent {
  source: PageViewLike;
  pageNumber: number;
  error?: unknown;
}

export class PdfViewerController {
  /** Page pdf.js considers current (shown in the toolbar). */
  readonly pageNumber = signal(1);
  readonly numPages = signal(0);
  /** Current scale (1 = 100%). */
  readonly scale = signal(1);
  /** Preset value ("page-width", "page-fit", "auto") or "" for a numeric scale. */
  readonly scalePreset = signal("page-width");
  readonly findStatus = signal<FindStatus>("idle");
  readonly findCount = signal({ current: 0, total: 0 });
  readonly outline = signal<OutlineNode[] | null>(null);
  readonly ready = signal(false);

  private pdfjs: Pdfjs | null = null;
  private eventBus: EventBus | null = null;
  private linkService: PDFLinkService | null = null;
  private findController: PDFFindController | null = null;
  private viewer: PDFViewer | null = null;
  private pdf: PDFDocumentProxy | null = null;
  private task: PDFDocumentLoadingTask | null = null;
  private destroyed = false;
  private disposers: (() => void)[] = [];

  private scrollTimer: ReturnType<typeof setTimeout> | null = null;
  /** True while a programmatic scroll is settling; the next debounce tick is swallowed. */
  private programmatic = false;
  private lastQuery = "";
  /** Page scroll mode: a wheel gesture that already scrolled inside the page must not flip it; flips lock until the wheel is quiet. */
  private wheelLocked = false;
  private wheelNatural = false;
  private wheelQuiet: ReturnType<typeof setTimeout> | null = null;
  /** Where (and on which page) the primary pointer went down in the PDF, to tell a click from a drag. */
  private downAt: { x: number; y: number; page: number } | null = null;
  /** Page picked in the PDF (click, text selection, quote, area quote); scroll-follow keeps it while in view (§6). */
  private pickedPage: number | null = null;
  /** Per-page DOM decorators (recall highlights / margin markers, §8.1); re-run after every page render. */
  readonly pageDecorators = new Set<(pageDiv: HTMLDivElement, page: number) => void>();

  constructor(
    readonly container: HTMLDivElement,
    readonly viewerEl: HTMLDivElement,
  ) {}

  /** Load pdf.js (once) and open `data`. Throws on corrupt PDFs; PdfOpenCancelled on password cancel. */
  async open(data: Uint8Array, sha256: string, onPassword: (incorrect: boolean) => Promise<string | null>) {
    const pdfjs = await loadPdfjs();
    if (this.destroyed) return null;
    this.pdfjs = pdfjs;
    this.setupViewer();
    const { task, pdf } = await openPdf(pdfjs, { data, onPassword });
    if (this.destroyed) {
      void task.destroy();
      return null;
    }
    this.task = task;
    this.pdf = pdf;
    setLineCacheDocument(pdf, sha256);
    this.numPages.value = pdf.numPages;
    this.viewer!.setDocument(pdf);
    this.linkService!.setDocument(pdf, null);
    void this.loadOutline(pdf);
    return pdf;
  }

  private setupViewer(): void {
    if (this.viewer || !this.pdfjs) return;
    const { lib, viewer: V } = this.pdfjs;
    const eventBus = new V.EventBus();
    const linkService = new V.PDFLinkService({
      eventBus,
      // External links open in a new window; the app window must never navigate away (§3).
      externalLinkTarget: V.LinkTarget.BLANK,
      externalLinkRel: "noopener noreferrer",
    });
    const findController = new V.PDFFindController({ eventBus, linkService });
    const viewer = new V.PDFViewer({
      container: this.container,
      viewer: this.viewerEl,
      eventBus,
      linkService,
      findController,
      // No scripting manager: PDF scripting disabled (§3).
      annotationMode: lib.AnnotationMode.ENABLE,
      annotationEditorMode: lib.AnnotationEditorType.DISABLE,
      imageResourcesPath: `${PDFJS_BASE}web/images/`,
      // iOS caps canvases at ~16.7 M px and kills tabs that use too much memory: phones get 4 M px,
      // tablets 16 M px (§3). pdf.js itself keeps at most ~10 rendered pages in its buffer.
      maxCanvasPixels: isPhone.peek() || isSmallTouchDevice() ? 4096 * 1024 : isTablet.peek() ? 4096 * 4096 : undefined,
    });
    linkService.setViewer(viewer);
    this.eventBus = eventBus;
    this.linkService = linkService;
    this.findController = findController;
    this.viewer = viewer;

    eventBus.on("pagesinit", () => this.onPagesInit());
    eventBus.on("pagechanging", (e: { pageNumber: number }) => {
      this.pageNumber.value = e.pageNumber;
    });
    eventBus.on("scalechanging", (e: { scale: number; presetValue?: string }) => {
      this.scale.value = e.scale;
      this.scalePreset.value = e.presetValue ?? "";
    });
    eventBus.on("textlayerrendered", (e: LayerEvent) => this.onTextLayerRendered(e));
    eventBus.on("pagerendered", (e: LayerEvent) => {
      void this.ensureOverlay(e.source.div, e.pageNumber);
      this.applyMarker(e.source.div, e.pageNumber);
      for (const fn of this.pageDecorators) fn(e.source.div, e.pageNumber);
    });
    eventBus.on(
      "updatefindmatchescount",
      (e: { matchesCount: { current: number; total: number } }) => {
        this.findCount.value = e.matchesCount;
      },
    );
    eventBus.on(
      "updatefindcontrolstate",
      (e: { state: number; matchesCount?: { current: number; total: number } }) => {
        const FS = this.pdfjs!.viewer.FindState;
        this.findStatus.value =
          e.state === FS.FOUND
            ? "found"
            : e.state === FS.NOT_FOUND
              ? "notfound"
              : e.state === FS.WRAPPED
                ? "wrapped"
                : "pending";
        if (e.matchesCount) this.findCount.value = e.matchesCount;
      },
    );

    const onScroll = () => this.onScroll();
    this.container.addEventListener("scroll", onScroll, { passive: true });
    this.disposers.push(() => this.container.removeEventListener("scroll", onScroll));
    const onWheel = (e: WheelEvent) => this.onWheel(e);
    this.container.addEventListener("wheel", onWheel, { passive: false });
    this.disposers.push(() => this.container.removeEventListener("wheel", onWheel));
    const onDown = (e: PointerEvent) => this.onPagePointerDown(e);
    const onUp = (e: PointerEvent) => this.onPagePointerUp(e);
    const onCancel = () => (this.downAt = null);
    this.container.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    this.disposers.push(() => {
      this.container.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    });
  }

  private onPagePointerDown(e: PointerEvent): void {
    this.downAt = null;
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    // Links, marker buttons and the scrollbar (the container itself) never pick a page.
    if (!target || target.closest("a, button, input, select, textarea, [contenteditable]")) return;
    const pageEl = target.closest<HTMLElement>(".page[data-page-number]");
    if (!pageEl || !this.viewerEl.contains(pageEl)) return;
    const page = Number(pageEl.dataset.pageNumber);
    if (Number.isInteger(page) && page >= 1) this.downAt = { x: e.clientX, y: e.clientY, page };
  }

  /**
   * A click on a page, or a text selection dragged from it, makes that page the notes page (§6): the right page of
   * a spread, or another page in view while scrolling continuously. The PDF does not move.
   */
  private onPagePointerUp(e: PointerEvent): void {
    const down = this.downAt;
    this.downAt = null;
    if (!down || !e.isPrimary || !this.ready.peek()) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP_PX) {
      // A drag counts only when it selected text in the PDF (not, say, a touch pan that was not cancelled).
      const sel = getSelection();
      if (!sel || sel.isCollapsed || !sel.anchorNode || !this.container.contains(sel.anchorNode)) return;
    }
    this.pickedPage = down.page;
    pdfViewingPage.value = null;
    // "pdf-scroll": the PDF itself never scrolls for a page it already shows.
    setCurrentPage(down.page, "pdf-scroll");
  }

  // ---------------------------------------------------------------------------------------------
  // Layout: continuous / page scrolling and single / two-page spreads (pdf.js ScrollMode / SpreadMode)

  /** Apply the scroll + spread settings; keeps the page the user is looking at. */
  private applyLayout(scroll: PdfScrollMode, spread: PdfSpreadMode): void {
    const v = this.viewer;
    if (!v || !this.pdfjs) return;
    const { ScrollMode, SpreadMode } = this.pdfjs.viewer;
    const sm = scroll === "page" ? ScrollMode.PAGE : ScrollMode.VERTICAL;
    const sp = spread === "odd" ? SpreadMode.ODD : spread === "even" ? SpreadMode.EVEN : SpreadMode.NONE;
    if (v.scrollMode === sm && v.spreadMode === sp) return;
    const keep = this.ready.peek() ? this.centerPage() : null;
    v.spreadMode = sp;
    v.scrollMode = sm;
    if (keep !== null) this.scrollToPage(keep);
  }

  private isPageMode(): boolean {
    return !!this.viewer && !!this.pdfjs && this.viewer.scrollMode === this.pdfjs.viewer.ScrollMode.PAGE;
  }

  /** Spread mode the pdf.js viewer is laid out in right now. */
  private spreadMode(): PdfSpreadMode {
    const SM = this.pdfjs?.viewer.SpreadMode;
    const mode = this.viewer?.spreadMode;
    if (!SM || mode === undefined) return "none";
    return mode === SM.ODD ? "odd" : mode === SM.EVEN ? "even" : "none";
  }

  /** First page of the row (spread) that contains `page`. */
  rowStart(page: number): number {
    return spreadRowStart(page, this.spreadMode());
  }

  /** Wheel in page mode: at the end of the page a further wheel turn flips to the next / previous page. */
  private onWheel(e: WheelEvent): void {
    if (!this.isPageMode() || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.container.clientHeight : 1;
    const dy = e.deltaY * unit;
    if (Math.abs(dy) < 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    if (this.wheelQuiet) clearTimeout(this.wheelQuiet);
    this.wheelQuiet = setTimeout(() => {
      this.wheelQuiet = null;
      this.wheelLocked = false;
      this.wheelNatural = false;
    }, 180);
    const c = this.container;
    const down = dy > 0;
    // A freshly shown page rests a page margin (12 px) below the very top: that already counts as the top.
    const canScroll = down ? c.scrollTop + c.clientHeight < c.scrollHeight - 1 : c.scrollTop > 16;
    if (canScroll) {
      this.wheelNatural = true;
      return;
    }
    e.preventDefault();
    if (this.wheelLocked || this.wheelNatural) return;
    this.wheelLocked = true;
    this.stepPage(down ? 1 : -1);
  }

  private onPagesInit(): void {
    if (!this.viewer) return;
    this.applyLayout(settings.peek().pdfScroll, effectivePdfSpread());
    this.viewer.currentScaleValue = "page-width";
    this.ready.value = true;
    // pdf.js only re-fits "Fit width / Fit page / Automatic" on a window resize. The container also changes size when
    // the outline opens, the split is dragged or the toolbar wraps, so refit on any size change of the container.
    if (typeof ResizeObserver !== "undefined") {
      let size = `${this.container.clientWidth}x${this.container.clientHeight}`;
      let raf = 0;
      const ro = new ResizeObserver(() => {
        const now = `${this.container.clientWidth}x${this.container.clientHeight}`;
        if (now === size || raf) return;
        size = now;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const preset = this.scalePreset.peek();
          if (this.viewer && (preset === "page-width" || preset === "page-fit" || preset === "auto")) this.viewer.currentScaleValue = preset;
        });
      });
      ro.observe(this.container);
      this.disposers.push(() => {
        ro.disconnect();
        if (raf) cancelAnimationFrame(raf);
      });
    }
    this.disposers.push(effect(() => this.applyLayout(settings.value.pdfScroll, effectivePdfSpread())));
    // Initial position = current page (e.g. last position restored by the document lifecycle).
    const initial = currentPage.peek().page;
    if (initial > 1) this.scrollToPage(initial);
    this.disposers.push(installPdfRecall(this));
    // Follow the shared current page (§5). "pdf-scroll" originates here and is never fed back.
    this.disposers.push(
      effect(() => {
        const { page, source } = currentPage.value;
        if (source === "pdf-scroll") return;
        const center = this.centerPage();
        if (source === "quote") {
          // A quoted page (text or area) is picked like a clicked one: it stays the notes page while in view.
          this.pickedPage = page;
          if (!this.isPageVisible(page)) this.scrollToPage(page);
        } else if (this.rowStart(center) !== this.rowStart(page)) {
          this.scrollToPage(page);
        }
        if (pdfViewingPage.peek() === page) pdfViewingPage.value = null;
      }),
    );
    this.disposers.push(
      effect(() => {
        const set = pagesWithNotes.value;
        if (!this.viewer) return;
        for (let i = 1; i <= this.viewer.pagesCount; i++) this.applyMarker(this.pageDiv(i), i, set);
      }),
    );
    this.disposers.push(
      effect(() => {
        const on = lineOverlayEnabled.value;
        for (const div of this.viewerEl.querySelectorAll<HTMLDivElement>(".page[data-page-number]")) {
          if (on) {
            if (div.querySelector(".textLayer")) void this.ensureOverlay(div, Number(div.dataset.pageNumber));
          } else div.querySelector(":scope > .prLineNums")?.remove();
        }
      }),
    );
  }

  private onTextLayerRendered(e: LayerEvent): void {
    const pv = e.source;
    const layer = pv.textLayer?.div;
    if (!layer || e.error) return;
    void getPageText(e.pageNumber)
      .then((text) => {
        let divs: HTMLElement[] | null = null;
        try {
          divs = pv._textHighlighter?.textDivs ?? null;
        } catch {
          divs = null;
        }
        if (!tagTextLayer(layer, text.items, divs)) {
          console.warn(`[pdf] text layer of page ${e.pageNumber} does not match getTextContent items`);
        }
        layer.dataset.prHasText = text.hasText ? "1" : "0";
      })
      .catch((err) => console.warn("[pdf] getPageText failed", err));
    // Warm the line cache so quoting can run synchronously within the user gesture.
    void getPageLines(e.pageNumber).catch(() => {});
    void this.ensureOverlay(pv.div, e.pageNumber);
  }

  /** Page view element (exists for every page, rendered or not), or null when out of range. */
  getPageDiv(page: number): HTMLDivElement | null {
    if (!this.viewer || page < 1 || page > this.viewer.pagesCount) return null;
    return this.pageDiv(page);
  }

  get pagesCount(): number {
    return this.viewer?.pagesCount ?? 0;
  }

  private pageDiv(page: number): HTMLDivElement {
    return (this.viewer!.getPageView(page - 1) as PageViewLike).div;
  }

  private applyMarker(div: HTMLDivElement, page: number, set = pagesWithNotes.peek()): void {
    div.toggleAttribute("data-pr-has-notes", set.has(page));
  }

  private async ensureOverlay(pageDiv: HTMLDivElement, page: number): Promise<void> {
    if (!lineOverlayEnabled.peek()) return;
    if (pageDiv.querySelector(":scope > .prLineNums")) return;
    let entry;
    try {
      entry = await getPageLines(page);
    } catch {
      return; // line model unavailable (error reported on quote)
    }
    if (!lineOverlayEnabled.peek() || pageDiv.querySelector(":scope > .prLineNums")) return;
    const { height } = entry.viewport;
    const box = document.createElement("div");
    box.className = "prLineNums";
    box.setAttribute("aria-hidden", "true");
    for (const line of entry.pageLines.lines) {
      const s = document.createElement("span");
      s.textContent = String(line.number);
      s.style.top = `${((line.top / height) * 100).toFixed(3)}%`;
      s.style.height = `${(((line.bottom - line.top) / height) * 100).toFixed(3)}%`;
      box.append(s);
    }
    pageDiv.append(box);
  }

  private async loadOutline(pdf: PDFDocumentProxy): Promise<void> {
    try {
      const raw = await pdf.getOutline();
      if (this.pdf !== pdf) return;
      type RawNode = {
        title: string;
        dest: string | unknown[] | null;
        url: string | null;
        bold: boolean;
        italic: boolean;
        items: RawNode[];
      };
      const conv = (nodes: RawNode[], prefix: string): OutlineNode[] =>
        nodes.map((n, i) => ({
          id: `${prefix}${i}`,
          title: n.title,
          dest: n.dest,
          url: n.url ?? null,
          bold: !!n.bold,
          italic: !!n.italic,
          children: conv(n.items ?? [], `${prefix}${i}.`),
        }));
      this.outline.value = raw ? conv(raw as unknown as RawNode[], "") : [];
    } catch {
      this.outline.value = [];
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Navigation & page sync

  /** Page at the vertical center of the viewport (binary search over page rects). */
  centerPage(): number {
    const v = this.viewer;
    if (!v || v.pagesCount === 0) return 1;
    if (this.isPageMode()) {
      // Only the shown page / spread is attached to the viewer.
      const shown = this.viewerEl.querySelector<HTMLElement>(".page[data-page-number]");
      return shown ? Number(shown.dataset.pageNumber) : this.rowStart(v.currentPageNumber);
    }
    const c = this.container.getBoundingClientRect();
    const cy = c.top + c.height / 2;
    let lo = 0;
    let hi = v.pagesCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pageDiv(mid + 1).getBoundingClientRect().top <= cy) lo = mid;
      else hi = mid - 1;
    }
    const r = this.pageDiv(lo + 1).getBoundingClientRect();
    if (cy > r.bottom && lo + 1 < v.pagesCount) {
      const next = this.pageDiv(lo + 2).getBoundingClientRect();
      if (next.top - cy < cy - r.bottom) return this.rowStart(lo + 2);
    }
    // A spread counts as one position: its left page.
    return this.rowStart(lo + 1);
  }

  isPageVisible(page: number): boolean {
    if (!this.viewer || page < 1 || page > this.viewer.pagesCount) return false;
    if (!this.viewerEl.contains(this.pageDiv(page))) return false; // page scroll mode: other pages are detached
    const c = this.container.getBoundingClientRect();
    const r = this.pageDiv(page).getBoundingClientRect();
    return r.bottom > c.top && r.top < c.bottom;
  }

  /** Programmatic scroll to the top of `page`; the resulting scroll events do not feed back (§6). */
  scrollToPage(page: number): void {
    const v = this.viewer;
    // A torn-down, detached or hidden viewer (e.g. another PDF replaced this one) cannot scroll: pdf.js would log
    // "offsetParent is not set -- cannot scroll".
    if (!v || v.pagesCount === 0 || this.destroyed || !this.container.offsetParent) return;
    const p = Math.max(1, Math.min(page, v.pagesCount));
    this.programmatic = true;
    this.restartScrollTimer();
    v.scrollPageIntoView({ pageNumber: p });
  }

  /**
   * Programmatic scroll so that the fraction `yFrac` (0 = top, 1 = bottom) of `page` sits at 30% of the
   * viewport height (recall, §8.1). Does not feed back into the shared current page (§6).
   */
  scrollToPagePoint(page: number, yFrac: number): void {
    const v = this.viewer;
    if (!v || page < 1 || page > v.pagesCount) return;
    this.scrollToPage(page);
    const c = this.container.getBoundingClientRect();
    const r = this.pageDiv(page).getBoundingClientRect();
    const y = r.top - c.top + Math.max(0, Math.min(1, yFrac)) * r.height;
    this.programmatic = true;
    this.restartScrollTimer();
    this.container.scrollTop = Math.max(0, this.container.scrollTop + y - this.container.clientHeight * 0.3);
  }

  private restartScrollTimer(): void {
    if (this.scrollTimer) clearTimeout(this.scrollTimer);
    this.scrollTimer = setTimeout(() => this.onScrollSettled(), SCROLL_FOLLOW_DEBOUNCE_MS);
  }

  private onScroll(): void {
    this.restartScrollTimer();
  }

  private onScrollSettled(): void {
    this.scrollTimer = null;
    if (this.programmatic) {
      this.programmatic = false;
      return;
    }
    if (!this.ready.value) return;
    let p = this.centerPage();
    // Notes may sit on the right page of the spread the PDF shows: that is the same position.
    const shared = currentPage.peek().page;
    if (this.rowStart(p) === this.rowStart(shared)) p = shared;
    // A picked page stays the notes page while it is still in view; once it scrolls out, the center page wins.
    if (this.pickedPage !== null && (this.pickedPage !== shared || !this.isPageVisible(this.pickedPage))) this.pickedPage = null;
    if (this.pickedPage !== null) p = this.pickedPage;
    if (notesEditorFocused.peek()) {
      pdfViewingPage.value = p === currentPage.peek().page ? null : p;
    } else {
      pdfViewingPage.value = null;
      setCurrentPage(p, "pdf-scroll");
    }
  }

  /** Move one page relative to the center page (PageDown/PageUp in the PDF pane, §6). */
  stepPage(delta: number): void {
    if (!this.viewer) return;
    // One page, or one spread (two-page views), further.
    const target = stepSpread(this.centerPage(), delta > 0 ? 1 : -1, this.spreadMode(), this.viewer.pagesCount);
    setCurrentPage(target, "pdf-nav");
    // If the shared page did not change (already there), still bring the page top into view.
    if (this.centerPage() !== target) this.scrollToPage(target);
  }

  // ---------------------------------------------------------------------------------------------
  // Zoom

  setScaleValue(value: string): void {
    if (this.viewer) this.viewer.currentScaleValue = value;
  }
  zoomIn(): void {
    this.viewer?.increaseScale();
  }
  zoomOut(): void {
    this.viewer?.decreaseScale();
  }

  // ---------------------------------------------------------------------------------------------
  // Find

  find(query: string, opts: { again?: boolean; previous?: boolean } = {}): void {
    if (!this.eventBus) return;
    if (query === "") {
      this.closeFind();
      return;
    }
    const type = opts.again && query === this.lastQuery ? "again" : "";
    this.lastQuery = query;
    this.eventBus.dispatch("find", {
      source: this,
      type,
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: !!opts.previous,
      matchDiacritics: false,
    });
  }

  closeFind(): void {
    this.lastQuery = "";
    this.eventBus?.dispatch("findbarclose", { source: this });
    this.findStatus.value = "idle";
    this.findCount.value = { current: 0, total: 0 };
  }

  // ---------------------------------------------------------------------------------------------
  // Outline / links

  goToOutline(node: OutlineNode): void {
    if (node.dest && this.linkService) {
      void this.linkService.goToDestination(node.dest as never);
    } else if (node.url && /^https?:/i.test(node.url)) {
      window.open(node.url, "_blank", "noopener,noreferrer");
    }
  }

  // ---------------------------------------------------------------------------------------------

  destroy(): void {
    this.destroyed = true;
    if (this.scrollTimer) clearTimeout(this.scrollTimer);
    if (this.wheelQuiet) clearTimeout(this.wheelQuiet);
    for (const d of this.disposers.splice(0)) d();
    this.ready.value = false;
    try {
      this.viewer?.setDocument(null as never);
      this.linkService?.setDocument(null, null);
    } catch {
      /* ignore */
    }
    void this.task?.destroy();
    this.pdf = null;
    this.task = null;
    setLineCacheDocument(null, null);
  }
}
