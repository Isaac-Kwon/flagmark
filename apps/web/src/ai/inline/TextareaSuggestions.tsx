// Inline AI suggestions for the plain Markdown textarea: a floating box at the comment whose range holds the
// caret, and small gutter markers for the other suggestions on the page. Nothing here changes the editor layout
// (everything is position: fixed in viewport coordinates) and nothing touches the note until Accept.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { notesReadOnly } from "../../app/state";
import { textareaCaretRect } from "../quick/caret";
import { layoutRect } from "../../app/zoom";
import { suggestionAt, type InlineHandlers, type InlineSuggestion } from "./model";
import "./inline.css";

interface Layout {
  active: { s: InlineSuggestion; original: string; x: number; y: number; w: number; maxH: number; lineTop: number } | null;
  markers: { s: InlineSuggestion; x: number; y: number }[];
}

const findTa = (root: HTMLElement | null) =>
  root?.closest<HTMLElement>(".notes")?.querySelector<HTMLTextAreaElement>("textarea.notes-editor:not(.notes-overall__editor)") ?? null;

export function TextareaSuggestions({ list, handlers }: { list: readonly InlineSuggestion[]; handlers: InlineHandlers }) {
  const root = useRef<HTMLSpanElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ list, handlers });
  latest.current = { list, handlers };
  const schedule = useRef<() => void>(() => {});
  const [layout, setLayout] = useState<Layout>({ active: null, markers: [] });
  const readOnly = notesReadOnly.value;

  useEffect(() => {
    const ta = findTa(root.current);
    if (!ta) return;
    let raf = 0;
    let composing = false;
    // The suggestion whose range holds the caret (the one the box shows).
    const suggestionAtCaret = () =>
      document.activeElement === ta && ta.selectionStart === ta.selectionEnd ? suggestionAt(latest.current.list, ta.selectionStart) : null;

    const compute = () => {
      raf = 0;
      const items = latest.current.list;
      if (composing || ta.offsetParent === null || !items.length) return setLayout({ active: null, markers: [] });
      const box = layoutRect(ta);
      const atCaret = suggestionAtCaret();
      let active: Layout["active"] = null;
      const markers: Layout["markers"] = [];
      for (const s of items) {
        if (s === atCaret) {
          const at = textareaCaretRect(ta, s.kind === "replace" ? s.to : s.from);
          active = {
            s,
            original: ta.value.slice(s.from, s.to),
            x: box.left + 12,
            y: at.y + at.h + 4,
            w: Math.min(box.width - 24, 440),
            maxH: Math.max(80, box.height * 0.4),
            lineTop: at.y,
          };
        } else {
          const first = textareaCaretRect(ta, s.from);
          if (first.y < box.top - 2 || first.y > box.bottom - first.h) continue;
          markers.push({ s, x: box.left + ta.clientWidth - 30, y: first.y + (first.h - 16) / 2 });
        }
      }
      setLayout({ active, markers });
    };
    const sched = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    schedule.current = sched;

    const onKeyDown = (e: KeyboardEvent) => {
      if (composing || e.isComposing || ta.offsetParent === null) return;
      // From the caret now, not from the last layout: that runs a frame later, so a key pressed right after
      // the caret moved would act on the suggestion the caret just left.
      const id = suggestionAtCaret()?.id;
      if (!id) return;
      if (e.key === "Enter" && e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (!notesReadOnly.peek()) latest.current.handlers.accept(id);
      } else if (e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        latest.current.handlers.reject(id);
      }
    };
    const onCompStart = () => {
      composing = true;
      sched();
    };
    const onCompEnd = () => {
      composing = false;
      sched();
    };
    const evs = ["input", "keyup", "click", "scroll", "focus", "blur", "select"] as const;
    for (const ev of evs) ta.addEventListener(ev, sched);
    ta.addEventListener("keydown", onKeyDown);
    ta.addEventListener("compositionstart", onCompStart);
    ta.addEventListener("compositionend", onCompEnd);
    document.addEventListener("selectionchange", sched);
    window.addEventListener("resize", sched);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sched) : null;
    ro?.observe(ta);
    sched();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      for (const ev of evs) ta.removeEventListener(ev, sched);
      ta.removeEventListener("keydown", onKeyDown);
      ta.removeEventListener("compositionstart", onCompStart);
      ta.removeEventListener("compositionend", onCompEnd);
      document.removeEventListener("selectionchange", sched);
      window.removeEventListener("resize", sched);
      ro?.disconnect();
      schedule.current = () => {};
    };
  }, []);

  // The list changes after jobs finish / the note is edited: lay out again.
  useEffect(() => schedule.current(), [list]);

  // Keep the box inside the editor: if it would run past the bottom, put it above the caret line instead.
  useLayoutEffect(() => {
    const el = boxRef.current;
    const a = layout.active;
    const ta = findTa(root.current);
    if (!el || !a || !ta) return;
    const box = layoutRect(ta);
    const h = el.offsetHeight;
    let top = a.y;
    if (top + h > box.bottom - 4) top = Math.max(box.top + 4, a.lineTop - h - 4);
    el.style.top = `${top}px`;
  }, [layout]);

  const a = layout.active;
  const keep = (e: Event) => e.preventDefault(); // keep the textarea's focus and caret while pressing buttons
  return (
    <span ref={root} class="ai-inl-root">
      {layout.markers.map(({ s, x, y }) => (
        <button
          key={s.id}
          type="button"
          class="ai-inl-marker"
          data-testid="ai-inline-marker"
          data-kind={s.kind}
          style={{ left: `${x}px`, top: `${y}px` }}
          title={`${s.label}: ${s.text}`}
          aria-label={s.label}
          onMouseDown={keep}
          onClick={() => {
            const ta = findTa(root.current);
            if (!ta) return;
            ta.focus();
            // Replace: the end of its range (inside it); insert: its anchor.
            ta.setSelectionRange(s.to, s.to);
            schedule.current();
          }}
        >
          ✦
        </button>
      ))}
      {a && (
        <div
          ref={boxRef}
          class="ai-inl-box"
          data-testid="ai-inline-box"
          data-id={a.s.id}
          data-kind={a.s.kind}
          role="group"
          aria-label={a.s.label}
          style={{ left: `${a.x}px`, top: `${a.y}px`, width: `${a.w}px` }}
        >
          <div class="ai-inl-box__head">
            <span class="ai-inl-box__tag">✦ {a.s.label}</span>
            <span class="ai-inl-box__actions">
              <button
                type="button"
                class="ai-inl-btn ai-inl-btn--accept"
                data-testid="ai-inline-accept"
                disabled={readOnly}
                onMouseDown={keep}
                onClick={() => handlers.accept(a.s.id)}
              >
                ✓ {t("ai.inline.accept", "Accept")}
              </button>
              <button
                type="button"
                class="ai-inl-btn"
                data-testid="ai-inline-reject"
                title={t("ai.inline.reject", "Reject")}
                aria-label={t("ai.inline.reject", "Reject")}
                onMouseDown={keep}
                onClick={() => handlers.reject(a.s.id)}
              >
                ✕
              </button>
            </span>
          </div>
          <div class="ai-inl-box__body" style={{ maxHeight: `${a.maxH}px` }}>
            {a.s.kind === "replace" && a.original && <div class="ai-inl-box__old">{a.original}</div>}
            <div class="ai-inl-box__new" data-testid="ai-inline-text">{a.s.text}</div>
          </div>
          <div class="ai-inl-box__hint">{t("ai.inline.keys", "Alt+Enter accept · Esc reject")}</div>
        </div>
      )}
    </span>
  );
}
