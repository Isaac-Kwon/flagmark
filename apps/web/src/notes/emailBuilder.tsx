// GUI builder for one email-format template (core/emailFormat.ts): the template as a row of blocks per line.
// Field blocks come from the palette (drag them in, or click to insert after the selected block / at the end),
// text is typed into text blocks, "Line break" starts a new line. Blocks are reordered by dragging or with the
// move buttons of the selected block (keyboard and touch, where HTML drag and drop is unreliable). A selected field
// can carry text before / after it that is shown only when the field has a value (an optional part `[[…]]`).
import { useEffect, useRef, useState } from "preact/hooks";
import { parseTemplate, serializeTemplate, type TemplateToken } from "@pdf-reviewer/core";
import { t } from "../app/i18n";

/** Localized label of a field. */
export function fieldLabel(name: string): string {
  switch (name) {
    case "n":
      return t("email.field.n", "No.");
    case "page":
      return t("email.field.page", "Page");
    case "lines":
      return t("email.field.lines", "Line numbers");
    case "start":
      return t("email.field.start", "First line");
    case "end":
      return t("email.field.end", "Last line");
    case "quote":
      return t("email.field.quote", "Quote");
    case "comment":
      return t("email.field.comment", "Comment");
    case "area":
      return t("email.field.area", "Marked area");
    case "file":
      return t("email.field.file", "PDF file name");
    case "reviewer":
      return t("email.field.reviewer", "Reviewer");
    case "date":
      return t("email.field.date", "Date");
    case "count":
      return t("email.field.count", "Number of comments");
    default:
      return name;
  }
}

const MIME = "application/x-pdf-reviewer-block";
type DragData = { from: number } | { field: string } | { text: true } | { brk: true };

/** Text that could break the template syntax around a field (before / after). */
const cleanAround = (s: string) => s.replace(/[\n{}]|\[\[|\]\]/g, "");

interface Props {
  template: string;
  fields: readonly string[];
  onChange: (template: string) => void;
  /** Accessible name of the canvas (which template is edited). */
  label: string;
}

export function EmailBuilder(props: Props) {
  // Tokens live here while editing (re-parsing on every keystroke would merge text blocks and move focus); they are
  // read from the template once: the owner remounts the builder (key) when the template changes from outside
  // (preset, template text, reset), see FormatEditor in emailView.tsx.
  const [tokens, setTokens] = useState<TemplateToken[]>(() => parseTemplate(props.template));
  const live = useRef(tokens);
  live.current = tokens;
  const [sel, setSel] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ index: number; side: "before" | "after" | "end" } | null>(null);
  const focusText = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusText.current === null) return;
    const el = root.current?.querySelector<HTMLInputElement>(`[data-block="${focusText.current}"] input`);
    focusText.current = null;
    el?.focus();
  });

  const commit = (next: TemplateToken[], keepEmptyText = false) => {
    const cleaned = keepEmptyText ? next : next.filter((tk) => tk.kind !== "text" || tk.text !== "");
    live.current = cleaned;
    setTokens(cleaned);
    const s = serializeTemplate(cleaned);
    props.onChange(s);
  };

  const newToken = (d: DragData): TemplateToken | null => {
    if ("field" in d) return { kind: "field", name: d.field, before: "", after: "" };
    if ("text" in d) return { kind: "text", text: "" };
    if ("brk" in d) return { kind: "break" };
    return null;
  };

  /** Insert or move a block so that it ends up at position `at` (index in the current list). */
  const place = (d: DragData, at: number) => {
    const next = [...live.current];
    let pos = at;
    let tok: TemplateToken | null;
    if ("from" in d) {
      [tok] = next.splice(d.from, 1);
      if (d.from < pos) pos--;
    } else {
      tok = newToken(d);
    }
    if (!tok) return;
    next.splice(pos, 0, tok);
    if (tok.kind === "text") focusText.current = pos;
    setSel(pos);
    commit(next, tok.kind === "text");
  };

  const insertFromPalette = (d: DragData) => place(d, sel === null ? live.current.length : sel + 1);

  const move = (delta: -1 | 1) => {
    if (sel === null) return;
    const to = sel + delta;
    if (to < 0 || to >= live.current.length) return;
    const next = [...live.current];
    [next[sel], next[to]] = [next[to], next[sel]];
    setSel(to);
    commit(next);
  };

  const remove = (i: number) => {
    const next = live.current.filter((_, k) => k !== i);
    setSel(null);
    commit(next);
  };

  const update = (i: number, tk: TemplateToken, keepEmpty = false) => {
    const next = [...live.current];
    next[i] = tk;
    commit(next, keepEmpty);
  };

  // ---- drag and drop ----
  const readDrag = (e: DragEvent): DragData | null => {
    const raw = e.dataTransfer?.getData(MIME);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as DragData;
    } catch {
      return null;
    }
  };
  const startDrag = (e: DragEvent, d: DragData) => {
    e.dataTransfer?.setData(MIME, JSON.stringify(d));
    e.dataTransfer?.setData("text/plain", "");
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "copyMove";
  };
  const overBlock = (e: DragEvent, i: number) => {
    if (!e.dataTransfer?.types.includes(MIME)) return;
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDrop({ index: i, side: e.clientX < r.left + r.width / 2 ? "before" : "after" });
  };
  const overRowEnd = (e: DragEvent, at: number) => {
    if (!e.dataTransfer?.types.includes(MIME)) return;
    e.preventDefault();
    setDrop({ index: at, side: "end" });
  };
  const onDrop = (e: DragEvent) => {
    const d = readDrag(e);
    const target = drop;
    setDrop(null);
    if (!d || !target) return;
    e.preventDefault();
    e.stopPropagation();
    place(d, target.side === "after" ? target.index + 1 : target.index);
  };

  // Rows: lines separated by break blocks; a break block is shown at the end of its row.
  const rows: { items: number[]; end: number }[] = [];
  let cur: number[] = [];
  tokens.forEach((tk, i) => {
    cur.push(i);
    if (tk.kind === "break") {
      rows.push({ items: cur, end: i });
      cur = [];
    }
  });
  rows.push({ items: cur, end: tokens.length });

  const selTok = sel !== null ? tokens[sel] : undefined;
  const dropClass = (i: number) => (drop && drop.side !== "end" && drop.index === i ? ` is-drop-${drop.side}` : "");

  return (
    <div class="eb" ref={root} data-testid="email-builder" onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}>
      <div class="eb-palette" role="toolbar" aria-label={t("email.palette", "Blocks")}>
        {props.fields.map((f) => (
          <button
            type="button"
            key={f}
            class="eb-chip eb-chip--field"
            draggable
            data-testid={`eb-add-${f}`}
            title={t("email.paletteHint", "Drag into the format, or click to insert")}
            onDragStart={(e) => startDrag(e, { field: f })}
            onClick={() => insertFromPalette({ field: f })}
          >
            {fieldLabel(f)}
          </button>
        ))}
        <button type="button" class="eb-chip eb-chip--text" draggable data-testid="eb-add-text" onDragStart={(e) => startDrag(e, { text: true })} onClick={() => insertFromPalette({ text: true })}>
          {t("email.block.text", "Text")}
        </button>
        <button type="button" class="eb-chip eb-chip--break" draggable data-testid="eb-add-break" onDragStart={(e) => startDrag(e, { brk: true })} onClick={() => insertFromPalette({ brk: true })}>
          ↵ {t("email.block.break", "Line break")}
        </button>
      </div>

      <div class="eb-canvas" role="list" aria-label={props.label} onDrop={onDrop} onDragOver={(e) => overRowEnd(e, tokens.length)}>
        {rows.map((row, ri) => (
          <div class="eb-row" key={ri}>
            {row.items.map((i) => {
              const tk = tokens[i];
              const common = {
                key: i,
                role: "listitem" as const,
                "data-block": String(i),
                class: `eb-block eb-block--${tk.kind}${sel === i ? " is-selected" : ""}${dropClass(i)}`,
                draggable: true,
                onDragStart: (e: DragEvent) => startDrag(e, { from: i }),
                onDragOver: (e: DragEvent) => overBlock(e, i),
                onDrop,
              };
              if (tk.kind === "text") {
                // Dragged by its grip only, so selecting text in the input still works.
                return (
                  <span {...common} draggable={false} onClick={() => setSel(i)}>
                    <span class="eb-grip" draggable onDragStart={(e) => startDrag(e as DragEvent, { from: i })} aria-hidden="true">
                      ⠿
                    </span>
                    <TextInput
                      text={tk.text}
                      onFocus={() => setSel(i)}
                      onText={(v) => update(i, { kind: "text", text: v }, true)}
                      onDone={(v) => v === "" && commit(live.current)}
                    />
                  </span>
                );
              }
              if (tk.kind === "break") {
                return (
                  <span {...common} tabIndex={0} title={t("email.block.break", "Line break")} onClick={() => setSel(i)}>
                    ↵
                  </span>
                );
              }
              return (
                <span {...common} tabIndex={0} data-field={tk.name} onClick={() => setSel(i)} onKeyDown={(e) => (e.key === "Delete" || e.key === "Backspace") && remove(i)}>
                  {tk.before && <span class="eb-around">{tk.before}</span>}
                  <span class="eb-field">{fieldLabel(tk.name)}</span>
                  {tk.after && <span class="eb-around">{tk.after}</span>}
                </span>
              );
            })}
            <span class="eb-rowend" onDragOver={(e) => { e.stopPropagation(); overRowEnd(e, row.end); }} onDrop={onDrop} aria-hidden="true">
              {drop?.side === "end" && drop.index === row.end ? <span class="eb-caret" /> : null}
            </span>
          </div>
        ))}
        {tokens.length === 0 && <p class="eb-empty">{t("email.builderEmpty", "Empty. Drag blocks here, or click them above.")}</p>}
      </div>

      {selTok && sel !== null && (
        <div class="eb-inspector" data-testid="eb-inspector">
          {selTok.kind === "field" && (
            <>
              <label>
                {t("email.before", "Text before")}
                <input
                  data-testid="eb-before"
                  value={selTok.before}
                  onInput={(e) => update(sel, { ...selTok, before: cleanAround((e.currentTarget as HTMLInputElement).value) })}
                />
              </label>
              <label>
                {t("email.after", "Text after")}
                <input
                  data-testid="eb-after"
                  value={selTok.after}
                  onInput={(e) => update(sel, { ...selTok, after: cleanAround((e.currentTarget as HTMLInputElement).value) })}
                />
              </label>
              <span class="eb-hint">{t("email.aroundHint", "Shown only when {field} has a value.", { field: fieldLabel(selTok.name) })}</span>
            </>
          )}
          <span class="eb-actions">
            <button type="button" class="btn btn--ghost" disabled={sel === 0} onClick={() => move(-1)} aria-label={t("email.moveLeft", "Move left")} title={t("email.moveLeft", "Move left")}>
              ◀
            </button>
            <button type="button" class="btn btn--ghost" disabled={sel === tokens.length - 1} onClick={() => move(1)} aria-label={t("email.moveRight", "Move right")} title={t("email.moveRight", "Move right")}>
              ▶
            </button>
            <button type="button" class="btn btn--ghost" data-testid="eb-remove" onClick={() => remove(sel)}>
              {t("email.remove", "Remove")}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * A text block's input. It keeps its own draft while focused, so fast typing and IME composition are never
 * overwritten by a re-render that still carries an older template (the value goes through settings and back).
 */
function TextInput(props: { text: string; onFocus: () => void; onText: (v: string) => void; onDone: (v: string) => void }) {
  const [draft, setDraft] = useState(props.text);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(props.text);
  }, [props.text]);
  return (
    <input
      class="eb-text"
      value={draft}
      size={Math.max(2, Array.from(draft).length + 1)}
      aria-label={t("email.block.text", "Text")}
      onFocus={() => {
        focused.current = true;
        props.onFocus();
      }}
      onInput={(e) => {
        const v = e.currentTarget.value;
        setDraft(v);
        props.onText(v);
      }}
      onBlur={() => {
        focused.current = false;
        props.onDone(draft);
      }}
    />
  );
}
