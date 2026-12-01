// Phone layout (§2.2): the Notes pane lives in a bottom sheet over the full-screen PDF.
// Three snap heights (collapsed / half / full), draggable handle, ◀ 12p ▶ header with swipe paging.

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { currentPage, dirtySinceExport, doc, notes } from "../app/state";
import { goPageDelta } from "../notes/controller";
import { IconButton } from "../app/IconButton";
import { keyboardOffset, safeBottom, safeTop, startViewportTracking, visualHeight } from "./viewport";
import { viewportHeight } from "./device";
import "./mobile.css";

import { sheetSnap, type SheetSnap } from "./sheetState";
export { sheetSnap, type SheetSnap };
const ORDER: SheetSnap[] = ["collapsed", "half", "full"];
/** Grip row + page bar. */
const COLLAPSED_CONTENT_PX = 68;
/** Horizontal travel (px) that counts as a page swipe. */
const SWIPE_PX = 48;
/** Movement (px) before a gesture locks to an axis. */
const LOCK_PX = 8;


function snapHeights(vvh: number, sab: number, sat: number): Record<SheetSnap, number> {
  const collapsed = COLLAPSED_CONTENT_PX + sab;
  const full = Math.max(collapsed, Math.round(vvh - sat));
  const half = Math.min(full, Math.max(collapsed + 120, Math.round(vvh * 0.5)));
  return { collapsed, half, full };
}

function firstLine(text: string): string {
  for (const l of text.split("\n")) if (l.trim() !== "") return l.trim();
  return "";
}

export function MobileSheet({ children }: { children: ComponentChildren }) {
  const snap = sheetSnap.value;
  /** A vertical drag is in progress (the sheet then sits at drag height and moves by transform only). */
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLElement | null>(null);

  useEffect(() => startViewportTracking(), []);
  // IconButton does not forward refs: look the menu button up once the sheet is mounted.
  useEffect(() => {
    menuBtnRef.current = rootRef.current?.querySelector<HTMLElement>(".msheet-menu-btn") ?? null;
  });

  const page = currentPage.value.page;
  const numPages = doc.value?.numPages ?? 0;
  const summary = firstLine(notes.value.get(page) ?? "");
  const kb = keyboardOffset.value;
  const heights = snapHeights(visualHeight.value, safeBottom.value, safeTop.value);
  // Keep the sheet inside the visual viewport while the keyboard is up (editor stays visible).
  const maxH = Math.max(COLLAPSED_CONTENT_PX, visualHeight.value - safeTop.value);
  const height = Math.min(heights[snap], maxH);
  /** Box height while dragging: the tallest the sheet can get, so the drag itself never re-lays out the notes. */
  const dragBoxH = Math.max(heights.collapsed, Math.min(heights.full, maxH));

  // The PDF pane ends where the sheet starts (collapsed/half; a full sheet just covers it), reaching under the
  // sheet's rounded top corners so they show the PDF. Measured from the sheet's real position, with the snap height
  // the sheet itself uses: on iOS Home Screen apps innerHeight and the visual viewport disagree, and a PDF bottom
  // from one with a sheet height from the other left a band of app background above a half-open sheet.
  // While the keyboard is up the PDF keeps its place (the sheet moves up over it).
  const layoutH = viewportHeight.value;
  const snapH = snap === "collapsed" ? heights.collapsed : Math.min(heights.half, maxH);
  useLayoutEffect(() => {
    const st = document.documentElement.style;
    st.setProperty("--sheet-vis-h", `${Math.round(height + kb)}px`);
    const sheetEl = rootRef.current;
    const app = sheetEl?.closest(".app");
    if (kb > 0 || !sheetEl || !app) return;
    // The sheet's bottom edge stays put while its height animates or a drag transform is cleared.
    const below = app.getBoundingClientRect().bottom - sheetEl.getBoundingClientRect().bottom;
    const corner = parseFloat(getComputedStyle(sheetEl).borderTopLeftRadius) || 0;
    st.setProperty("--pdf-bottom", `${Math.max(0, Math.round(snapH + below - corner))}px`);
  }, [snapH, height, kb, layoutH]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--pdf-bottom");
      document.documentElement.style.removeProperty("--sheet-vis-h");
    },
    [],
  );

  const setSnap = (s: SheetSnap) => {
    sheetSnap.value = s;
    if (s === "collapsed") setMenuOpen(false);
  };
  const step = (dir: 1 | -1) => {
    const i = ORDER.indexOf(sheetSnap.peek());
    setSnap(ORDER[Math.max(0, Math.min(ORDER.length - 1, i + dir))]);
  };

  // Collapsed content is clipped and must not take focus. Dialogs (.dlg-backdrop) render inside the notes
  // pane but are fixed-position overlays, so they are never made inert.
  // A layout effect, in step with the render that opens the sheet: as a plain effect (after paint; late when rAF
  // is throttled) the editor stayed inert for a moment, and a tap into it right after opening was lost.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const apply = () => {
      for (const c of Array.from(el.querySelectorAll(":scope > .notes > *"))) {
        if (snap === "collapsed" && !c.classList.contains("dlg-backdrop")) c.setAttribute("inert", "");
        else c.removeAttribute("inert");
      }
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [snap]);

  // Focusing the editor (e.g. via a keyboard shortcut) opens the sheet so the caret is visible.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLTextAreaElement && sheetSnap.peek() === "collapsed") setSnap("half");
    };
    rootRef.current?.addEventListener("focusin", onFocusIn);
    const root = rootRef.current;
    return () => root?.removeEventListener("focusin", onFocusIn);
  }, []);

  // Menu: outside tap / Escape closes it; choosing an action closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest(".notes-foot") || menuBtnRef.current?.contains(el)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // ---- drag / swipe on the header ---------------------------------------------------------------
  // Window-level listeners follow the pointer for the whole gesture (a finger is implicitly captured by the
  // touched element; a mouse is not, and a drag leaves the header at once).
  /** A swipe/drag that started on a header button must not also click it. */
  const swallowClick = useRef(false);
  const stopGesture = useRef<(() => void) | null>(null);
  useEffect(() => () => stopGesture.current?.(), []);

  const onPointerDown = (e: PointerEvent) => {
    swallowClick.current = false;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = e.target as Element;
    if (target.closest("input, select")) return;
    stopGesture.current?.();
    const el = rootRef.current;
    if (!el) return;
    const g = { id: e.pointerId, x: e.clientX, y: e.clientY, startH: height, h: height, axis: null as "x" | "y" | null, onButton: !!target.closest("button") };
    const clampH = (h: number) => Math.max(heights.collapsed, Math.min(dragBoxH, h));
    // The drag never renders or changes layout: the sheet is laid out once at dragBoxH and only its transform
    // moves (compositor-only; the browser coalesces the writes per frame). Re-rendering the notes and re-laying
    // out the editor and the page on every pointermove made the drag lag on iPhone.
    const paint = () => {
      el.style.transform = `translateY(${Math.round(dragBoxH - g.h)}px)`;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== g.id) return;
      const dx = ev.clientX - g.x;
      const dy = ev.clientY - g.y;
      if (!g.axis) {
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
        g.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        swallowClick.current = true;
        if (g.axis === "y") {
          // Set synchronously (the render below is async) so no frame shows the tall box untranslated.
          el.classList.add("msheet--drag");
          el.style.height = `${dragBoxH}px`;
          paint();
          setDragging(true);
        }
      }
      if (g.axis === "y") {
        g.h = clampH(g.startH - dy);
        paint();
      }
    };
    const end = (ev: PointerEvent, cancelled: boolean) => {
      if (ev.pointerId !== g.id) return;
      stopGesture.current?.();
      const dx = ev.clientX - g.x;
      const dy = ev.clientY - g.y;
      if (g.axis === "y") {
        const want = cancelled ? g.h : clampH(g.startH - dy);
        const best = cancelled ? snap : ORDER.reduce((p, q) => (Math.abs(heights[q] - want) < Math.abs(heights[p] - want) ? q : p));
        // Back to a real height at the dragged size (flushed), then let the height transition run to the snap.
        el.style.transform = "";
        el.style.height = `${Math.round(want)}px`;
        void el.offsetHeight;
        el.classList.remove("msheet--drag");
        el.style.height = `${Math.round(Math.min(heights[best], maxH))}px`;
        setDragging(false);
        setSnap(best);
        return;
      }
      if (cancelled) return;
      if (g.axis === "x") {
        if (Math.abs(dx) >= SWIPE_PX) void goPageDelta(dx < 0 ? 1 : -1);
      } else if (!g.onButton && snap === "collapsed") {
        setSnap("half"); // tap on the collapsed bar opens it
      }
    };
    const up = (ev: PointerEvent) => end(ev, false);
    const cancel = (ev: PointerEvent) => end(ev, true);
    // A held mouse passing over the PDF would select its text, and the next press on the header would start a
    // native drag of that selection, which stops pointer events (the sheet then sticks mid-drag).
    const noNative = (ev: Event) => ev.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    document.addEventListener("selectstart", noNative, true);
    document.addEventListener("dragstart", noNative, true);
    stopGesture.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      document.removeEventListener("selectstart", noNative, true);
      document.removeEventListener("dragstart", noNative, true);
      stopGesture.current = null;
    };
  };

  const onGripKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowUp") step(1);
    else if (e.key === "ArrowDown") step(-1);
    else if (e.key === "Home") setSnap("collapsed");
    else if (e.key === "End") setSnap("full");
    else if (e.key === "Enter" || e.key === " ") setSnap(ORDER[(ORDER.indexOf(snap) + 1) % ORDER.length]);
    else return;
    e.preventDefault();
  };

  const toggleMenu = () => {
    if (!menuOpen && snap === "collapsed") setSnap("half");
    setMenuOpen((o) => !o);
  };

  const label = (n: number) => `${n}p`;
  const snapIndex = ORDER.indexOf(snap);

  return (
    <section
      class={`msheet${dragging ? " msheet--drag" : ""}${menuOpen ? " msheet--menu" : ""}`}
      ref={rootRef}
      aria-label={t("notes.sheet", "Notes")}
      data-snap={snap}
      style={{ height: `${Math.round(dragging ? dragBoxH : height)}px`, bottom: `${kb}px` }}
    >
      <div
        class="msheet-head"
        onPointerDown={onPointerDown}
        onClickCapture={(e) => {
          if (swallowClick.current) {
            swallowClick.current = false;
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <div
          class="msheet-grip"
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("mobile.sheet.handle", "Notes sheet height")}
          aria-valuemin={0}
          aria-valuemax={ORDER.length - 1}
          aria-valuenow={snapIndex}
          aria-valuetext={snapText(snap)}
          tabIndex={0}
          onKeyDown={onGripKey}
        >
          <span class="msheet-grip-bar" />
        </div>
        <div class="msheet-bar tb">
          <IconButton
            icon="chevron-left"
            class="msheet-btn msheet-prev"
            onClick={() => void goPageDelta(-1)}
            disabled={page <= 1}
            label={t("notes.prev", "Previous page")}
          />
          <span class="msheet-page" aria-live="polite" title={numPages > 0 ? `${page} / ${numPages}` : undefined}>
            {label(page)}
          </span>
          <IconButton
            icon="chevron-right"
            class="msheet-btn msheet-next"
            onClick={() => void goPageDelta(1)}
            disabled={numPages > 0 && page >= numPages}
            label={t("notes.next", "Next page")}
          />
          <span class={summary ? "msheet-summary" : "msheet-summary msheet-summary--empty"}>
            {summary || t("mobile.sheet.empty", "Tap to write a note")}
          </span>
          {dirtySinceExport.value && <span class="msheet-dirty" title={t("notes.unsaved", "Unsaved changes (not exported)")} role="status" aria-label={t("notes.unsaved", "Unsaved changes (not exported)")} />}
          <IconButton
            icon="chevron-down"
            class="msheet-btn msheet-shorter"
            onClick={() => step(-1)}
            disabled={snap === "collapsed"}
            label={t("mobile.sheet.shorter", "Make the notes sheet smaller")}
          />
          <IconButton
            icon="chevron-up"
            class="msheet-btn msheet-taller"
            onClick={() => step(1)}
            disabled={snap === "full"}
            label={t("mobile.sheet.taller", "Make the notes sheet larger")}
          />
          <IconButton
            icon="more"
            class="msheet-btn msheet-menu-btn"
            aria-haspopup="true"
            aria-expanded={menuOpen}
            label={t("mobile.sheet.menu", "More actions")}
            onClick={toggleMenu}
          />
        </div>
      </div>
      <div class="msheet-body" ref={bodyRef} onClick={(e) => (e.target as Element).closest(".notes-foot .btn") && setMenuOpen(false)}>
        {children}
      </div>
    </section>
  );
}

function snapText(s: SheetSnap): string {
  return s === "collapsed" ? t("mobile.sheet.collapsed", "Collapsed") : s === "half" ? t("mobile.sheet.half", "Half") : t("mobile.sheet.full", "Full");
}
