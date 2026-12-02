// AI quick access inside the notes pane: right-click menu and a small "AI" button next to the selection.
// Mount `<NotesQuickAccess />` once inside the `.notes` container (it locates the editor through that container).
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { notesReadOnly } from "../../app/state";
import { getEditor } from "../../notes/controller";
import { can, notesRegion, startAsk, startPolish, startTranslate, startTranslateTo, translateToLabel } from "../entry";
import { quickContextMenu, quickSelection, translateTargets } from "../store";
import { textareaCaretRect } from "./caret";
import { layoutRect, toLayoutRect } from "../../app/zoom";
import { openQuickMenu, type QuickItem } from "./QuickMenu";
import "./quick.css";

async function pasteFromClipboard(): Promise<void> {
  try {
    const text = await navigator.clipboard.readText();
    if (text) document.execCommand("insertText", false, text);
  } catch {
    /* clipboard read denied */
  }
}

/**
 * Translate items: one "Translate → <language>" per preset target (AI settings), then the window for any other
 * language ("… (other)…" when presets exist).
 */
function translateItems(scope: "note" | "quote", label: string, otherLabel: string): QuickItem[] {
  const presets = translateTargets.value;
  const disabled = !can.ask();
  return [
    ...presets.map((code): QuickItem => ({ label: translateToLabel(code), action: "translate-to", disabled, run: () => startTranslateTo(code, undefined, scope) })),
    { label: presets.length ? otherLabel : label, action: "translate", disabled, run: () => startTranslate(undefined, scope) },
  ];
}

/**
 * The menu depends on where the selection / caret is. In a quote block: actions on that quote (or the selected
 * part of it). In the Markdown the user wrote: actions on the selection or the comment text, no quote actions.
 */
function buildItems(hasSel: boolean): QuickItem[] {
  const readOnly = notesReadOnly.value;
  const items: QuickItem[] =
    notesRegion() === "quote"
      ? [
          { label: t("ai.quick.explainQuote", "Explain the quote"), action: "explain", disabled: !can.ask(), run: () => startAsk("explain") },
          ...translateItems("quote", t("ai.quick.translateQuote", "Translate the quote…"), t("ai.quick.translateQuoteOther", "Translate the quote (other)…")),
          { label: t("ai.quick.askQuote", "Ask about this quote…"), shortcut: "Alt+K", action: "ask", disabled: !can.ask(), run: () => startAsk() },
          { separator: true },
        ]
      : [
          {
            label: hasSel ? t("ai.quick.polishSel", "Polish selection") : t("ai.quick.polish", "Polish comment"),
            shortcut: "Alt+P",
            action: "polish",
            disabled: !can.polish(),
            run: () => startPolish(),
          },
          ...(hasSel
            ? translateItems("note", t("ai.quick.translateSel", "Translate selection…"), t("ai.quick.translateSelOther", "Translate selection (other)…"))
            : translateItems("note", t("ai.quick.translateComment", "Translate comment…"), t("ai.quick.translateCommentOther", "Translate comment (other)…"))),
          { separator: true },
        ];
  if (hasSel) {
    items.push(
      { label: t("ai.quick.cut", "Cut"), action: "cut", disabled: readOnly, run: () => void document.execCommand("cut") },
      { label: t("ai.quick.copy", "Copy"), action: "copy", run: () => void document.execCommand("copy") },
    );
  }
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function") {
    items.push({ label: t("ai.quick.paste", "Paste"), action: "paste", disabled: readOnly, run: () => void pasteFromClipboard() });
  }
  items.push({ hint: t("ai.quick.browserMenuHint", "Shift+right-click: browser menu") });
  return items;
}

/** The visible notes editor element the pointer/selection is in: the Markdown textarea or the formatted view. */
function editorSurface(notes: HTMLElement): { ta: HTMLTextAreaElement | null; cm: HTMLElement | null } {
  // The page notes textarea, not the overall comment editor above it (notes/OverallPane.tsx).
  const ta = notes.querySelector<HTMLTextAreaElement>("textarea.notes-editor:not(.notes-overall__editor)");
  const cm = notes.querySelector<HTMLElement>(".notes-cm:not(.notes-overall__cm)");
  return { ta: ta && ta.offsetParent !== null ? ta : null, cm: cm && !cm.hidden ? cm : null };
}

export function NotesQuickAccess() {
  const root = useRef<HTMLSpanElement>(null);
  /** The menu was opened from the button: keep the button away until the next click / key in the editor. */
  const menuOpened = useRef(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const on = quickSelection.value;

  useEffect(() => {
    const notes = root.current?.closest<HTMLElement>(".notes");
    if (!notes) return;
    let raf = 0;
    let pointerDown = false;
    let hiddenByKey = false;

    const compute = () => {
      raf = 0;
      if (!quickSelection.peek() || pointerDown || hiddenByKey || menuOpened.current) return setPos(null);
      const ed = getEditor();
      if (!ed || !ed.hasFocus()) return setPos(null);
      const { from, to } = ed.getSelection();
      if (from === to) return setPos(null);
      const { ta, cm } = editorSurface(notes);
      let anchor: { x: number; y: number } | null = null;
      if (ta && document.activeElement === ta) {
        const c = textareaCaretRect(ta, ta.selectionEnd);
        const box = layoutRect(ta);
        if (c.y < box.top - 2 || c.y > box.bottom - c.h) return setPos(null); // scrolled out of view
        anchor = { x: c.x, y: c.y + c.h + 4 };
      } else if (cm) {
        const sel = document.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !cm.contains(sel.anchorNode)) return setPos(null);
        const rects = Array.from(sel.getRangeAt(0).getClientRects()).filter((r) => r.width > 0 || r.height > 0);
        const last = rects.length ? toLayoutRect(rects[rects.length - 1]) : null;
        if (!last) return setPos(null);
        anchor = { x: last.right, y: last.bottom + 4 };
      }
      if (!anchor) return setPos(null);
      const nb = layoutRect(notes);
      setPos({ x: Math.min(Math.max(anchor.x, nb.left + 8), nb.right - 48), y: Math.min(anchor.y, nb.bottom - 32) });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    const onPointerDown = (e: PointerEvent) => {
      // Pressing the AI button itself must not hide it (it would be gone before its click lands).
      if ((e.target as Element | null)?.closest?.(".ai-qbtn")) return;
      menuOpened.current = false;
      pointerDown = true;
      hiddenByKey = false;
      setPos(null);
    };
    const onPointerUp = () => {
      pointerDown = false;
      schedule();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      menuOpened.current = false;
      // Typing hides the button; selecting with Shift+arrows / Ctrl+A keeps it.
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) hiddenByKey = true;
      else if (e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") hiddenByKey = true;
      else hiddenByKey = false;
      if (hiddenByKey) setPos(null);
    };
    const onScroll = () => {
      hiddenByKey = true; // stay hidden until the next pointer/keyboard selection
      setPos(null);
    };
    const onContext = (e: MouseEvent) => {
      if (!quickContextMenu.peek() || e.shiftKey) return;
      const target = e.target as Node;
      const { ta, cm } = editorSurface(notes);
      if (!(ta && target === ta) && !(cm && cm.contains(target))) return;
      e.preventDefault();
      setPos(null);
      // The browser has already moved the caret to the click (right-button mousedown) when it was outside the selection.
      const ed = getEditor();
      const s = ed?.getSelection();
      openQuickMenu(e.clientX, e.clientY, buildItems(!!s && s.from !== s.to));
    };

    document.addEventListener("selectionchange", schedule);
    notes.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    notes.addEventListener("keydown", onKeyDown, true);
    notes.addEventListener("keyup", schedule);
    notes.addEventListener("scroll", onScroll, true);
    notes.addEventListener("contextmenu", onContext);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener("selectionchange", schedule);
      notes.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      notes.removeEventListener("keydown", onKeyDown, true);
      notes.removeEventListener("keyup", schedule);
      notes.removeEventListener("scroll", onScroll, true);
      notes.removeEventListener("contextmenu", onContext);
    };
  }, []);

  return (
    <span ref={root} class="ai-qroot">
      {on && pos && (
        <button
          type="button"
          class="ai-qbtn"
          data-testid="ai-quick-notes-btn"
          style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
          title={t("ai.quick.buttonTitle", "AI actions for the selection")}
          // Keep the editor selection and focus while pressing the button.
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            menuOpened.current = true;
            setPos(null);
            openQuickMenu(r.left, r.bottom + 4, buildItems(true));
          }}
        >
          {t("ai.quick.button", "AI")}
        </button>
      )}
    </span>
  );
}
