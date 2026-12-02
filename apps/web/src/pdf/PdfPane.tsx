// PDF pane (§3): pdf.js viewer, toolbar (outline, zoom, page, find, line overlay), quote button,
// page sync with Notes (§5/§6), dot markers for pages with notes (§8).
import type { ButtonHTMLAttributes, ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { registerActions } from "../app/actions";
import { t } from "../app/i18n";
import { levelEnabled, logEvent } from "../debug/log";
import { effect } from "@preact/signals";
import { currentPage, doc, setCurrentPage } from "../app/state";
import { getPageText } from "./lineCache";
import { isEditable, isLetterKey } from "./keys";
import { Outline } from "./Outline";
import { isCoarsePointer, isPageUnloading, PdfOpenCancelled } from "./pdfjs";
import { isPhone } from "../mobile/device";
import { quoteArea } from "./area";
import { AreaLayer } from "./areaLayer";
import { quoteSelection, textLayerSelectionRange } from "./quote";
import { lineOverlayEnabled, PdfViewerController } from "./viewer";
import { pdfMenuApi } from "./menu";
import { DetachButton } from "../session/DetachButton";
import { Icon, type IconName } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { ThemeToggle, themeModeLabel } from "../app/ThemeToggle";
import { cycleTheme, themeMode } from "../app/theme";
import { quickContextMenu, quickSelection } from "../ai/store";
import { openPdfQuickMenu } from "../ai/quick/pdfQuick";
import { layoutRect, toLayoutRect, uiZoom } from "../app/zoom";
import "../ai/quick/quick.css";
import "./pdf.css";

if (import.meta.env.DEV) void import("./testHooks").then((m) => m.installTestHooks());

const ZOOM_VALUES: { value: string; label: () => string }[] = [
  { value: "page-width", label: () => t("pdf.zoom.pageWidth", "Fit width") },
  { value: "page-fit", label: () => t("pdf.zoom.pageFit", "Fit page") },
  { value: "auto", label: () => t("pdf.zoom.auto", "Automatic") },
  ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((s) => ({ value: String(s), label: () => `${Math.round(s * 100)}%` })),
];

function errorMessage(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "InvalidPDFException" || name === "FormatError") {
    return t("pdf.error.invalid", "This file could not be opened: it is damaged or not a PDF.");
  }
  if (name === "PasswordException") return t("pdf.error.password", "Wrong password.");
  return t("pdf.error.generic", "Could not open the PDF: {msg}", { msg: String((e as Error)?.message ?? e) });
}

interface QuoteButtonPos {
  x: number;
  y: number;
}

/** Overflow menu for the PDF toolbar (visible only when the toolbar container is narrow; see pdf.css). */
function MoreMenu({ children }: { children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const btn = () => wrapRef.current?.querySelector<HTMLElement>(".prMoreBtn") ?? null;
  const items = () =>
    Array.from(wrapRef.current?.querySelectorAll<HTMLElement>(".prMenu [role^='menuitem'], .prMenu select") ?? []).filter(
      (e) => !(e as HTMLButtonElement).disabled && e.offsetParent !== null,
    );

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn()?.focus();
      return;
    }
    if (e.key === "Tab") return setOpen(false);
    // Arrows move between items, also off the zoom select (Enter / Space opens its list).
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (i + 1) % list.length;
    else if (e.key === "ArrowUp") next = (i <= 0 ? list.length : i) - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = list.length - 1;
    if (next < 0) return;
    e.preventDefault();
    list[next]?.focus();
  };

  return (
    <span class="prMore" ref={wrapRef} onKeyDown={onKeyDown}>
      <IconButton
        icon="more"
        class="prBtn prMoreBtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="prMoreMenu"
        label={t("pdf.more", "More tools")}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          id="prMoreMenu"
          class="prMenu"
          role="menu"
          aria-label={t("pdf.more", "More tools")}
          // Picking an action closes the menu (the zoom select and the theme cycle keep it open).
          onClick={(e) => {
            const el = (e.target as Element).closest<HTMLElement>("[role^='menuitem']");
            if (el && el.dataset.keepOpen === undefined) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </span>
  );
}

function MenuItem({
  icon,
  text,
  closes = true,
  class: cls,
  ...rest
}: { icon: IconName; text: string; closes?: boolean; class?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "icon" | "text" | "class" | "type">) {
  return (
    <button type="button" class={`prMenu__item${cls ? ` ${cls}` : ""}`} role="menuitem" data-keep-open={closes ? undefined : ""} {...rest}>
      <Icon name={icon} />
      <span class="prMenu__text">{text}</span>
      {rest["aria-checked"] !== undefined && <Icon name="check" size="sm" class="prMenu__check" />}
    </button>
  );
}

export function PdfPane() {
  const d = doc.value;
  if (!d) return null;
  // Keyed by session so every opened document gets a fresh viewer DOM.
  return <PdfPaneInner key={d.sessionId} sessionId={d.sessionId} />;
}

function PdfPaneInner({ sessionId }: { sessionId: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<Element | null>(null);

  const [ctrl, setCtrl] = useState<PdfViewerController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pw, setPw] = useState<{ incorrect: boolean; resolve: (v: string | null) => void } | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const [quotePos, setQuotePos] = useState<QuoteButtonPos | null>(null);
  const [pageHasText, setPageHasText] = useState(true);
  const coarse = isCoarsePointer() || isPhone.peek();
  const [areaMode, setAreaMode] = useState(false);

  // ---- load the document -----------------------------------------------------------------------
  useEffect(() => {
    const opened = doc.peek();
    if (!opened) return;
    const c = new PdfViewerController(containerRef.current!, viewerRef.current!);
    setCtrl(c);
    let alive = true;
    // Debug log: zoom changes (scale in percent and the preset, e.g. page-width).
    let lastZoom = "";
    const stopZoomLog = effect(() => {
      const line = `pdf zoom ${Math.round(c.scale.value * 100)}%${c.scalePreset.value ? ` (${c.scalePreset.value})` : ""}`;
      if (line === lastZoom) return; // only actual changes
      lastZoom = line;
      if (levelEnabled("debug")) logEvent("debug", "app", line);
    });
    (async () => {
      try {
        const data = new Uint8Array(await opened.blob.arrayBuffer());
        const pdf = await c.open(data, opened.sha256, (incorrect) =>
          new Promise<string | null>((resolve) => {
            if (!alive) return resolve(null);
            setPwValue("");
            setPw({
              incorrect,
              resolve: (v) => {
                setPw(null);
                resolve(v);
              },
            });
          }),
        );
        if (!pdf || !alive) return;
        const cur = doc.peek();
        if (cur && cur.sessionId === sessionId) doc.value = { ...cur, numPages: pdf.numPages };
        logEvent("info", "app", `pdf loaded, ${pdf.numPages} pages`);
        setLoading(false);
      } catch (e) {
        // A reload/navigation cancels the worker and module loads of an open in progress (WebKit reports
        // "Importing a module script failed"); that is not a failure worth logging or showing.
        if (!alive || isPageUnloading()) return;
        console.error("[pdf] open failed", e);
        setError(
          e instanceof PdfOpenCancelled
            ? t("pdf.error.passwordCancelled", "This PDF is password protected. Opening was cancelled.")
            : errorMessage(e),
        );
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
      stopZoomLog();
      c.destroy();
    };
  }, [sessionId]);

  // ---- cross-pane actions ----------------------------------------------------------------------
  useEffect(() => {
    registerActions({
      focusFind: () => {
        findRef.current?.focus();
        findRef.current?.select();
      },
      promptGotoPage: () => {
        const el = pageInputRef.current;
        if (!el) return;
        if (document.activeElement !== el) returnFocusRef.current = document.activeElement;
        el.focus();
        el.select();
      },
    });
  }, []);

  // ---- menubar (pdf/menu.ts): publish this pane's controls ------------------------------------------
  useEffect(() => {
    if (!ctrl) return;
    const api = {
      ctrl,
      outlineOpen,
      setOutlineOpen,
      areaMode,
      setAreaMode,
      canQuote: () => !!containerRef.current && !!textLayerSelectionRange(containerRef.current),
      quote: () => {
        if (!containerRef.current) return;
        setQuotePos(null);
        void quoteSelection(containerRef.current);
      },
    };
    pdfMenuApi.value = api;
    return () => {
      if (pdfMenuApi.peek() === api) pdfMenuApi.value = null;
    };
  }, [ctrl, outlineOpen, areaMode]);

  // ---- "page has no text" note for the current pdf.js page ------------------------------------
  const pdfPage = ctrl?.pageNumber.value ?? 1;
  const ready = ctrl?.ready.value ?? false;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    getPageText(pdfPage)
      .then((pt) => live && setPageHasText(pt.hasText))
      .catch(() => live && setPageHasText(true));
    return () => {
      live = false;
    };
  }, [pdfPage, ready]);

  // ---- quote button placement & global keys ----------------------------------------------------
  useEffect(() => {
    const container = containerRef.current!;
    let pointerDown = false;
    let raf = 0;
    const update = () => {
      raf = 0;
      const wrap = wrapRef.current;
      const range = pointerDown ? null : textLayerSelectionRange(container);
      if (!range || !wrap) return setQuotePos(null);
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
      // Layout px of the (zoomed) wrap: the text layer's rects are viewport px (app/zoom.ts).
      const z = uiZoom();
      const w = layoutRect(wrap, z);
      const last = toLayoutRect(rects[rects.length - 1] ?? range.getBoundingClientRect(), z);
      // Room for the Quote button, plus the AI button next to it when that is on.
      const x = Math.min(Math.max(last.right - w.left, 8), w.width - (quickSelection.peek() ? 140 : 90));
      let y = last.bottom - w.top + 6;
      if (y > w.height - 40) y = Math.max(last.top - w.top - 40, 8);
      setQuotePos({ x, y });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const onDown = () => {
      pointerDown = true;
      setQuotePos(null);
    };
    const onUp = () => {
      pointerDown = false;
      schedule();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey) return;
      const quoteKey = e.altKey ? e.code === "KeyQ" : isLetterKey(e, "q");
      if (quoteKey && !e.defaultPrevented) {
        if (!e.altKey && isEditable(document.activeElement)) return;
        if (!textLayerSelectionRange(container)) return;
        e.preventDefault();
        void quoteSelection(container);
        return;
      }
      const areaKey = e.altKey ? e.code === "KeyA" : isLetterKey(e, "a");
      if (areaKey && !e.defaultPrevented) {
        if (!e.altKey && isEditable(document.activeElement)) return;
        e.preventDefault();
        setAreaMode((on) => !on);
        return;
      }
      // Alt+G is bound globally by the app keyboard handler (notes/keyboardShortcuts.tsx), which
      // calls actions.promptGotoPage registered below.
    };
    // AI quick access: right-click on the PDF opens the AI menu (Shift+right-click keeps the browser menu).
    const onContext = (e: MouseEvent) => {
      if (!quickContextMenu.peek() || e.shiftKey || isCoarsePointer() || isPhone.peek()) return;
      e.preventDefault();
      openPdfQuickMenu(e.clientX, e.clientY, container);
    };
    container.addEventListener("contextmenu", onContext);
    document.addEventListener("selectionchange", schedule);
    container.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    container.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      container.removeEventListener("contextmenu", onContext);
      document.removeEventListener("selectionchange", schedule);
      container.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      container.removeEventListener("scroll", schedule);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // PageDown / PageUp while focus is inside the PDF pane (§6).
  const onRootKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== "PageDown" && e.key !== "PageUp") return;
    if (e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    ctrl?.stepPage(e.key === "PageDown" ? 1 : -1);
  };

  // ---- toolbar handlers --------------------------------------------------------------------------
  const commitPage = () => {
    if (pageDraft === null) return;
    const n = Number.parseInt(pageDraft, 10);
    setPageDraft(null);
    if (Number.isFinite(n) && ctrl) {
      setCurrentPage(Math.max(1, Math.min(n, ctrl.numPages.value || n)), "pdf-nav");
      // Already the shared page but scrolled elsewhere: still bring it into view.
      if (ctrl.centerPage() !== currentPage.peek().page) ctrl.scrollToPage(currentPage.peek().page);
    }
  };
  const restoreFocus = () => {
    const el = returnFocusRef.current as HTMLElement | null;
    returnFocusRef.current = null;
    if (el && el.isConnected && typeof el.focus === "function") el.focus();
  };

  const areaButton = (
    <IconButton
      icon="scan"
      class="prBtn prLowB"
      aria-pressed={areaMode}
      data-testid="area-mode"
      disabled={!ready}
      label={t("pdf.area", "Area selection")}
      title={t("pdf.area.title", "Area selection (A)")}
      // Phone: icon only, so the floating button stays clear of the centred Quote button.
      text={coarse && !isPhone.value ? t("pdf.area", "Area selection") : undefined}
      onClick={() => setAreaMode((on) => !on)}
    />
  );

  const numPages = ctrl?.numPages.value ?? 0;
  const scale = ctrl?.scale.value ?? 1;
  const preset = ctrl?.scalePreset.value ?? "page-width";
  const zoomValue = preset || String(scale);
  const zoomListed = ZOOM_VALUES.some((z) => z.value === zoomValue);
  const outline = ctrl?.outline.value ?? null;
  const findStatus = ctrl?.findStatus.value ?? "idle";
  const findCount = ctrl?.findCount.value ?? { current: 0, total: 0 };
  const overlayOn = lineOverlayEnabled.value;

  let findLabel = "";
  if (findQuery && findStatus === "notfound") findLabel = t("pdf.find.notFound", "Not found");
  else if (findQuery && findCount.total > 0) findLabel = `${findCount.current} / ${findCount.total}`;

  return (
    <div class="prPdf" ref={rootRef} onKeyDown={onRootKeyDown}>
      <div class="prPdf__toolbar tb" role="toolbar" aria-label={t("pdf.toolbar", "PDF tools")}>
        <IconButton
          icon="sidebar"
          class="prBtn"
          aria-expanded={outlineOpen}
          aria-controls="prOutlinePanel"
          label={t("pdf.outline.toggle", "Outline")}
          onClick={() => setOutlineOpen((o) => !o)}
        />
        <span class="tb-sep" aria-hidden="true" />

        <span class="prGroup tb-group">
          <IconButton icon="minus" class="prBtn prLow2" label={t("pdf.zoom.out", "Zoom out")} onClick={() => ctrl?.zoomOut()} />
          <select
            class="prSelect prLow tb-field"
            aria-label={t("pdf.zoom", "Zoom")}
            title={t("pdf.zoom", "Zoom")}
            value={zoomValue}
            onChange={(e) => ctrl?.setScaleValue((e.currentTarget as HTMLSelectElement).value)}
          >
            {ZOOM_VALUES.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label()}
              </option>
            ))}
            {!zoomListed && <option value={zoomValue}>{`${Math.round(scale * 100)}%`}</option>}
          </select>
          <IconButton icon="plus" class="prBtn prLow2" label={t("pdf.zoom.in", "Zoom in")} onClick={() => ctrl?.zoomIn()} />
        </span>
        <span class="tb-sep" aria-hidden="true" />

        <span class="prGroup tb-group prPageGroup">
          <input
            ref={pageInputRef}
            class="prPageInput tb-field"
            type="text"
            inputMode="numeric"
            aria-label={t("pdf.page", "Page number")}
            title={t("pdf.page.goto", "Go to page (Alt+G)")}
            value={pageDraft ?? String(ctrl?.pageNumber.value ?? 1)}
            onFocus={() => setPageDraft(String(ctrl?.pageNumber.value ?? 1))}
            onInput={(e) => setPageDraft((e.currentTarget as HTMLInputElement).value)}
            onBlur={() => setPageDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitPage();
                restoreFocus();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setPageDraft(null);
                restoreFocus();
              }
            }}
          />
          <span class="tb-muted prPageTotal">/ {numPages || "–"}</span>
        </span>
        <span class="tb-sep" aria-hidden="true" />

        <span class="prGroup prFind tb-group" role="search">
          <span class="tb-search prFindField">
            <Icon name="search" size="sm" />
            <input
              ref={findRef}
              class="prFindInput tb-field"
              type="search"
              placeholder={t("pdf.find.placeholder", "Find in PDF")}
              aria-label={t("pdf.find", "Find in PDF")}
              value={findQuery}
              onInput={(e) => {
                const q = (e.currentTarget as HTMLInputElement).value;
                setFindQuery(q);
                ctrl?.find(q);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  ctrl?.find(findQuery, { again: true, previous: e.shiftKey });
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setFindQuery("");
                  ctrl?.closeFind();
                }
              }}
            />
          </span>
          <IconButton
            icon="chevron-up"
            class="prBtn"
            label={t("pdf.find.prev", "Previous match")}
            title={t("pdf.find.prevTitle", "Previous match (Shift+Enter)")}
            disabled={!findQuery}
            onClick={() => ctrl?.find(findQuery, { again: true, previous: true })}
          />
          <IconButton
            icon="chevron-down"
            class="prBtn"
            label={t("pdf.find.next", "Next match")}
            title={t("pdf.find.nextTitle", "Next match (Enter)")}
            disabled={!findQuery}
            onClick={() => ctrl?.find(findQuery, { again: true })}
          />
          <span class={findStatus === "notfound" && findQuery ? "tb-muted prFindCount prFindCount--none" : "tb-muted prFindCount"} aria-live="polite">
            {findLabel}
          </span>
        </span>
        <span class="tb-sep" aria-hidden="true" />

        <span class="prGroup tb-group">
          <IconButton
            icon="hash"
            class="prBtn prLow"
            aria-pressed={overlayOn}
            label={t("pdf.lineNumbers", "Line numbers")}
            onClick={() => (lineOverlayEnabled.value = !overlayOn)}
          />
          {!coarse && areaButton}
        </span>

        <span class="detach-slot tb-group">
          <span class="prLowB">
            <ThemeToggle />
          </span>
          <DetachButton pane="pdf" />
          {/* Narrow pane (iPad split, 150 % text, narrow desktop split): the controls marked .prLow are hidden by a
              container query (pdf.css) and live in this menu instead. */}
          <MoreMenu>
            <label class="prMenu__row">
              <span>{t("pdf.zoom", "Zoom")}</span>
              <select
                class="field prMenu__select"
                aria-label={t("pdf.zoom", "Zoom")}
                value={zoomValue}
                onChange={(e) => ctrl?.setScaleValue((e.currentTarget as HTMLSelectElement).value)}
              >
                {ZOOM_VALUES.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label()}
                  </option>
                ))}
                {!zoomListed && <option value={zoomValue}>{`${Math.round(scale * 100)}%`}</option>}
              </select>
            </label>
            <MenuItem
              icon="hash"
              role="menuitemcheckbox"
              aria-checked={overlayOn}
              text={t("pdf.lineNumbers", "Line numbers")}
              onClick={() => (lineOverlayEnabled.value = !overlayOn)}
            />
            {!coarse && (
              <MenuItem
                class="prMenuB"
                icon="scan"
                role="menuitemcheckbox"
                aria-checked={areaMode}
                disabled={!ready}
                text={t("pdf.area", "Area selection")}
                onClick={() => setAreaMode((on) => !on)}
              />
            )}
            <MenuItem
              class="prMenuB"
              icon={themeMode.value === "dark" ? "moon" : themeMode.value === "light" ? "sun" : "monitor"}
              closes={false}
              text={t("pdf.menu.theme", "Theme: {mode}", { mode: themeModeLabel(themeMode.value) })}
              onClick={cycleTheme}
            />
            <div role="none" class="prMenuB">
              <DetachButton pane="pdf" menuItem />
            </div>
          </MoreMenu>
        </span>
      </div>

      <div class="prPdf__body">
        {outlineOpen && (
          <aside
            id="prOutlinePanel"
            class={isPhone.value ? "prOutline prOutline--sheet" : "prOutline"}
            aria-label={t("pdf.outline", "Outline")}
          >
            {isPhone.value && (
              // Phone: the outline is a simple list sheet (§2.3); closes after picking an entry.
              <div class="prOutline__head tb">
                <span>{t("pdf.outline", "Outline")}</span>
                <IconButton icon="x" class="prBtn" label={t("common.close", "Close")} onClick={() => setOutlineOpen(false)} />
              </div>
            )}
            {outline === null ? (
              <p class="prOutline__empty">{t("pdf.loading", "Loading…")}</p>
            ) : (
              <Outline
                nodes={outline}
                onSelect={(n) => {
                  ctrl?.goToOutline(n);
                  if (isPhone.peek()) setOutlineOpen(false);
                }}
              />
            )}
          </aside>
        )}
        <div class="prPdf__wrap" ref={wrapRef}>
          <div
            class="prPdf__container"
            ref={containerRef}
            tabIndex={0}
            aria-label={t("pdf.document", "PDF document")}
          >
            <div class="pdfViewer" ref={viewerRef} />
          </div>

          {/* The "PDF is viewing Np" badge (pdfViewingPage) is rendered by the Notes pane. */}
          {ready && !pageHasText && (
            <span class="prNote" role="note">
              <Icon name="info" size="sm" />
              {t("pdf.noText", "This page has no text: page notes only, or use area selection")}
            </span>
          )}
          {/* Touch (iPad, phone): the area button floats over the PDF instead of sitting in the toolbar. */}
          {coarse && <div class="prAreaBar">{areaButton}</div>}
          {areaMode && containerRef.current && (
            <AreaLayer
              container={containerRef.current}
              onCancel={() => setAreaMode(false)}
              onDone={(page, area) => {
                setAreaMode(false);
                void quoteArea(page, area);
              }}
            />
          )}

          {quotePos && (
            <div class={coarse ? undefined : "prQuoteGroup"} style={coarse ? undefined : { left: `${quotePos.x}px`, top: `${quotePos.y}px` }}>
              <button
                type="button"
                class={coarse ? "prQuoteBtn prQuoteBtn--fixed" : "prQuoteBtn"}
                title={t("pdf.quote.title", "Quote selection (Q)")}
                // Keep the text selection when pressing the button.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuotePos(null);
                  void quoteSelection(containerRef.current!);
                }}
              >
                <Icon name="quote" size="sm" />
                {t("pdf.quote", "Quote")}
                {!coarse && <kbd class="prQuoteBtn__key">Q</kbd>}
              </button>
              {quickSelection.value && (
                <button
                  type="button"
                  class={coarse ? "prQuoteBtn prQuoteBtn--fixed prQuoteBtn--aiFixed" : "prQuoteBtn prQuoteBtn--ai"}
                  data-testid="ai-quick-pdf-btn"
                  title={t("ai.quick.buttonTitle", "AI actions for the selection")}
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    openPdfQuickMenu(r.left, r.bottom + 4, containerRef.current!);
                  }}
                >
                  {t("ai.quick.button", "AI")}
                </button>
              )}
            </div>
          )}

          {loading && !error && !pw && (
            <div class="prPdf__overlay" role="status">
              {t("pdf.loading", "Loading…")}
            </div>
          )}
          {error && (
            <div class="prPdf__overlay prPdf__overlay--error" role="alert">
              <div class="prError">
                <Icon name="alert" size="lg" />
                <span>{error}</span>
              </div>
            </div>
          )}
          {pw && (
            <div class="prPdf__overlay">
              <form
                class="prPassword"
                onSubmit={(e) => {
                  e.preventDefault();
                  pw.resolve(pwValue);
                }}
              >
                <Icon name="lock" size="lg" />
                <label>
                  {pw.incorrect
                    ? t("pdf.password.incorrect", "Incorrect password. Try again:")
                    : t("pdf.password.prompt", "This PDF is password protected. Enter the password:")}
                  <input
                    class="field"
                    type="password"
                    autoFocus
                    autoComplete="off"
                    value={pwValue}
                    onInput={(e) => setPwValue((e.currentTarget as HTMLInputElement).value)}
                  />
                </label>
                <div class="prPassword__buttons">
                  <button type="button" class="btn" onClick={() => pw.resolve(null)}>
                    {t("pdf.password.cancel", "Cancel")}
                  </button>
                  <button type="submit" class="btn btn--primary">
                    {t("pdf.password.open", "Open")}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
