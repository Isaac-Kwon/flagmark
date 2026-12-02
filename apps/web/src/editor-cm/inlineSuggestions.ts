// Inline AI suggestions in the Formatted editor (docs/LLM.md A.6), track-changes style: a replace suggestion
// strikes through the original range and shows the suggested text in a block widget after the range's last line;
// an insert suggestion (an answer) only shows the widget after its anchor line. Decorations only: the document is
// never touched here. Accepting goes through InlineHandlers.accept (the job applies it with one undoable edit).
//
// The list comes in through setSuggestions (CodeMirrorEditor.setInlineSuggestions); between two lists it is mapped
// through document changes. During an IME composition only the decorations are mapped (§8.1); the editor defers new
// lists until the composition ends. Keys (when the caret is in a suggestion): Alt+Enter accepts, Escape rejects.
import { Prec, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { t } from "../app/i18n";
import type { InlineHandlers, InlineSuggestion } from "../ai/inline/model";
import { blockGap, el } from "./cards";
import { quoteCards } from "./livePreview";

/** Per-editor context: the handlers of the latest list and the editor's composition flag. */
export interface InlineCtx {
  handlers: InlineHandlers | null;
  composing(): boolean;
}

interface SugState {
  list: readonly InlineSuggestion[];
  deco: DecorationSet;
}

/** Replace the shown suggestions (positions in the current document). */
export const setSuggestionsEffect = StateEffect.define<readonly InlineSuggestion[]>();

export function sameSuggestions(a: readonly InlineSuggestion[], b: readonly InlineSuggestion[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((s, i) => {
    const o = b[i];
    return s.id === o.id && s.kind === o.kind && s.from === o.from && s.to === o.to && s.text === o.text && s.label === o.label;
  });
}

/** The suggestion the (empty) main selection is in: replace inside [from, to]; insert on its anchor line. */
export function activeSuggestion(state: EditorState, list: readonly InlineSuggestion[]): InlineSuggestion | null {
  const sel = state.selection.main;
  if (!sel.empty || !list.length) return null;
  const caret = sel.head;
  const hit = list.find((s) => s.kind === "replace" && caret >= s.from && caret <= s.to);
  if (hit) return hit;
  const line = state.doc.lineAt(caret);
  return list.find((s) => s.kind === "insert" && s.from >= line.from && s.from <= line.to) ?? null;
}

class SuggestionWidget extends WidgetType {
  constructor(
    readonly s: InlineSuggestion,
    readonly active: boolean,
    readonly readOnly: boolean,
    readonly ctx: InlineCtx,
    readonly field: StateField<SugState>,
  ) {
    super();
  }

  eq(o: SuggestionWidget): boolean {
    return (
      o.s.id === this.s.id &&
      o.s.kind === this.s.kind &&
      o.s.text === this.s.text &&
      o.s.label === this.s.label &&
      o.active === this.active &&
      o.readOnly === this.readOnly &&
      o.ctx === this.ctx &&
      o.field === this.field
    );
  }

  get estimatedHeight(): number {
    return 36 + this.s.text.split("\n").length * 22;
  }

  toDOM(view: EditorView): HTMLElement {
    const { s, ctx, field } = this;
    const root = el("div", `cm-ai-sug cm-ai-sug--${s.kind}${this.active ? " cm-ai-sug--active" : ""}`);
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", s.label);
    root.dataset.id = s.id;
    root.dataset.testid = "ai-cm-suggestion";

    const head = el("div", "cm-ai-sug-head");
    head.append(el("span", "cm-ai-sug-tag", s.label));
    if (this.active) head.append(el("span", "cm-ai-sug-hint", t("ai.inline.keys", "Alt+Enter accept · Esc reject")));
    const actions = el("span", "cm-ai-sug-actions");
    const acceptLabel = t("ai.inline.accept", "Accept");
    const rejectLabel = t("ai.inline.reject", "Reject");
    const accept = el("button", "cm-ai-sug-btn cm-ai-sug-accept", `✓ ${acceptLabel}`);
    accept.type = "button";
    accept.title = `${acceptLabel} (Alt+Enter)`;
    accept.setAttribute("aria-label", acceptLabel);
    accept.disabled = this.readOnly;
    accept.dataset.testid = "ai-inline-accept";
    const reject = el("button", "cm-ai-sug-btn cm-ai-sug-reject", "✕");
    reject.type = "button";
    reject.title = `${rejectLabel} (Esc)`;
    reject.setAttribute("aria-label", rejectLabel);
    reject.dataset.testid = "ai-inline-reject";
    for (const [b, run] of [
      [accept, () => ctx.handlers?.accept(s.id)],
      [reject, () => ctx.handlers?.reject(s.id)],
    ] as const) {
      // Keep the editor's caret and focus where they are.
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", (e) => {
        e.preventDefault();
        run();
      });
    }
    actions.append(accept, reject);
    head.append(actions);
    root.append(head);

    // Clicking the suggested text puts the caret on the suggestion (so the keys apply to it).
    const text = el("div", "cm-ai-sug-text", s.text);
    text.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const cur = view.state.field(field, false)?.list.find((x) => x.id === s.id);
      if (!cur) return;
      view.dispatch({ selection: { anchor: cur.kind === "replace" ? cur.to : cur.from } });
      view.focus();
    });
    root.append(text);
    return blockGap(root, "cm-ai-sug-wrap");
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const markCache = new Map<string, Decoration>();
const delMark = (active: boolean) => {
  const cls = active ? "cm-ai-sug-del cm-ai-sug-del--active" : "cm-ai-sug-del";
  return markCache.get(cls) ?? (markCache.set(cls, Decoration.mark({ class: cls })), markCache.get(cls)!);
};

/**
 * Where a widget meant to follow the line ending at `lineEnd` can go without landing inside a quote card (cards
 * are inclusive block replacements, so a widget at or inside one would be swallowed). Returns the position and
 * side (1: after the line ending there, -1: before the line starting there), or null.
 */
function safePlace(lineEnd: number, cards: Array<{ from: number; to: number }>, len: number): { pos: number; side: 1 | -1 } | null {
  const inCard = (p: number) => cards.find((c) => p >= c.from && p <= c.to);
  const c = inCard(lineEnd);
  if (!c) return { pos: lineEnd, side: 1 };
  // After the card: before the line that follows it.
  if (c.to < len && !inCard(c.to + 1)) return { pos: c.to + 1, side: -1 };
  // Card at the end of the note: after the line before it.
  if (c.from > 0 && !inCard(c.from - 1)) return { pos: c.from - 1, side: 1 };
  return null;
}

function build(state: EditorState, list: readonly InlineSuggestion[], ctx: InlineCtx, field: StateField<SugState>): DecorationSet {
  if (!list.length) return Decoration.none;
  const doc = state.doc;
  const len = doc.length;
  const cards = quoteCards(doc.toString());
  const active = activeSuggestion(state, list);
  const readOnly = state.readOnly;
  const out: Range<Decoration>[] = [];
  for (const s of list) {
    if (s.from < 0 || s.to > len || s.to < s.from) continue;
    const isActive = active?.id === s.id;
    if (s.kind === "replace") {
      // Polish targets are comment bodies (outside quote blocks); never decorate across a card.
      if (cards.some((c) => s.from < c.to && s.to > c.from)) continue;
      if (s.to > s.from) out.push(delMark(isActive).range(s.from, s.to));
    }
    const last = s.kind === "replace" && s.to > s.from ? s.to - 1 : s.from;
    const place = safePlace(doc.lineAt(last).to, cards, len);
    if (!place) continue;
    const widget = new SuggestionWidget(s, isActive, readOnly, ctx, field);
    out.push(Decoration.widget({ widget, block: true, side: place.side }).range(place.pos));
  }
  return Decoration.set(out, true);
}

/** Map suggestions through a change; a replace whose original text was deleted entirely is dropped. */
function mapList(list: readonly InlineSuggestion[], changes: ChangeDesc): InlineSuggestion[] {
  const out: InlineSuggestion[] = [];
  for (const s of list) {
    if (s.kind === "insert") {
      const at = changes.mapPos(s.from, 1);
      out.push({ ...s, from: at, to: at });
      continue;
    }
    const from = changes.mapPos(s.from, 1);
    const to = changes.mapPos(s.to, -1);
    if (to > from) out.push({ ...s, from, to });
  }
  return out;
}

export type SuggestionsField = StateField<SugState>;

/** The decorations field of one editor (the context stays in the closure). */
function suggestionsField(ctx: InlineCtx): SuggestionsField {
  const field: SuggestionsField = StateField.define<SugState>({
    create: () => ({ list: [], deco: Decoration.none }),
    update(v, tr) {
      let list = v.list;
      let set = false;
      for (const e of tr.effects) {
        if (e.is(setSuggestionsEffect)) {
          list = e.value;
          set = true;
        }
      }
      if (!set && tr.docChanged && list.length) list = mapList(list, tr.changes);
      // §8.1: no decoration rebuild during an IME composition (only map). The editor defers new lists until the
      // composition ends, so `set` is not expected here; keep the old decorations mapped if it happens anyway.
      if (ctx.composing() || tr.isUserEvent("input.type.compose")) return { list, deco: v.deco.map(tr.changes) };
      if (!list.length) return v.deco === Decoration.none && v.list === list ? v : { list, deco: Decoration.none };
      const roChanged = tr.startState.readOnly !== tr.state.readOnly;
      if (!set && !tr.docChanged && !tr.selection && !roChanged && !tr.effects.length) return v;
      return { list, deco: build(tr.state, list, ctx, field) };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  return field;
}

function runOnActive(view: EditorView, field: SuggestionsField, ctx: InlineCtx, accept: boolean): boolean {
  const v = view.state.field(field, false);
  if (!v || !ctx.handlers) return false;
  const s = activeSuggestion(view.state, v.list);
  if (!s) return false;
  if (accept) {
    if (view.state.readOnly) return false;
    ctx.handlers.accept(s.id);
  } else ctx.handlers.reject(s.id);
  return true;
}

/** The extension for one editor (decorations field + keys) and its field (to read the shown list). */
export function inlineSuggestions(ctx: InlineCtx): { field: SuggestionsField; extension: Extension } {
  const field = suggestionsField(ctx);
  return {
    field,
    extension: [
      field,
      Prec.high(
        keymap.of([
          { key: "Alt-Enter", run: (view) => runOnActive(view, field, ctx, true) },
          // Only swallowed when a suggestion is at the caret (run returns false otherwise).
          { key: "Escape", run: (view) => runOnActive(view, field, ctx, false), stopPropagation: true },
        ]),
      ),
    ],
  };
}
