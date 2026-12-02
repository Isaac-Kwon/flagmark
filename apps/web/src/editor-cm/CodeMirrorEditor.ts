// Pretty editing mode (§8.1): a CodeMirror 6 live-preview implementation of NotesEditor. Lazily imported by
// the Notes pane (its CodeMirror dependencies land in the `vendor-codemirror` chunk, §12.3).
//
// The document is always the plain Markdown note: decorations only change how it looks, so the output stays
// byte-identical to plain mode for the same edits. Deliberate choices for that:
//   * Enter inserts a bare "\n" (no auto-indent), Tab is handled by NotesPane (indent, see notes/indent.ts; CM has no Tab binding, so Esc then Tab still moves focus), no bracket closing, no
//     language-specific input rules. List continuation on Enter is shared with the textarea (NotesPane onEditorKey
//     -> notes/mdFormat.ts continueList), so both modes produce the same text.
//   * PageUp/PageDown (+Alt) go to the same handler as the textarea (NotesPane onEditorKey) through a capture
//     keydown listener, which also sees keys during an IME composition (CM itself ignores those); high-precedence
//     keymap entries swallow the keys so CM never runs its own page motion.
// All decorations come from one StateField (block widgets / multi-line replacements cannot come from a
// ViewPlugin). While an IME composition is active the field only maps its decorations through the changes.
import { EditorState, Compartment, Prec, StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, highlightActiveLine, keymap, placeholder, type DecorationSet } from "@codemirror/view";
import { history, historyKeymap, insertNewline, isolateHistory, redo, standardKeymap, undo } from "@codemirror/commands";
import { effect } from "@preact/signals";
import { doc, history as reviewHistory } from "../app/state";
import { t } from "../app/i18n";
import type { NotesEditor } from "../notes/editor";
import { isQuoteUncertain, recallCard, recallRevision } from "../recall/notesRecall";
import { computeLivePreview } from "./livePreview";
import { tagDeco } from "./tagDeco";
import { activeTags } from "../notes/tagStore";
import { CardWidget, el, type CardBehavior } from "./cards";
import { TaskWidget } from "./taskWidget";
import { inlineSuggestions, sameSuggestions, setSuggestionsEffect, type InlineCtx } from "./inlineSuggestions";
import type { InlineHandlers, InlineSuggestion } from "../ai/inline/model";
import "./cm.css";

/** Mutable per-editor context read by the decoration field (DOM state the EditorState cannot see). */
interface Ctx {
  page: number;
  composing: boolean;
  focused: boolean;
}

const refreshEffect = StateEffect.define<null>();
const pageEffect = StateEffect.define<number>();
const flashEffect = StateEffect.define<number | null>();

interface Preview {
  deco: DecorationSet;
  page: number;
  /** Position of a card to flash (recall reveal), mapped through changes. */
  flash: number | null;
}

const FLASH_MS = 1600;

// ---------------------------------------------------------------------------------------------
// Widgets (DOM APIs only, never innerHTML: §7.2). Quote cards: ./cards.ts (shared with the full view).

/** Card head click in the editor: recall in the PDF (§8.1 card -> PDF). */
const EDITOR_CARDS: CardBehavior = { onHead: (page, card) => recallCard(page, card.head, card.text), editable: true };

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    return el("span", "cm-md-bullet", "•");
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const hide = Decoration.replace({});
const taskOn = Decoration.replace({ widget: new TaskWidget(true, true) });
const taskOff = Decoration.replace({ widget: new TaskWidget(false, true) });
const markCache = new Map<string, Decoration>();
const lineCache = new Map<string, Decoration>();
const markDeco = (cls: string) => markCache.get(cls) ?? (markCache.set(cls, Decoration.mark({ class: cls })), markCache.get(cls)!);
const lineDeco = (cls: string) => lineCache.get(cls) ?? (lineCache.set(cls, Decoration.line({ class: cls })), lineCache.get(cls)!);

function buildDecorations(state: EditorState, page: number, flash: number | null, ctx: Ctx): DecorationSet {
  // Unfocused editor: render everything (the stored caret would otherwise keep the first block raw).
  const sels = ctx.focused ? state.selection.ranges.map((r) => ({ from: r.from, to: r.to })) : [];
  const lp = computeLivePreview(state.doc.toString(), sels, activeTags.peek());
  const out: Range<Decoration>[] = [];
  for (const c of lp.cards) {
    const widget = new CardWidget(c, page, isQuoteUncertain(page, c.text), flash !== null && flash >= c.from && flash <= c.to, EDITOR_CARDS);
    out.push(Decoration.replace({ widget, block: true }).range(c.from, c.to));
  }
  for (const s of lp.inline) {
    if (s.type === "hide") out.push(hide.range(s.from, s.to));
    else if (s.type === "bullet") out.push(bullet.range(s.from, s.to));
    else if (s.type === "task") out.push((s.checked ? taskOn : taskOff).range(s.from, s.to));
    else if (s.type === "mark") out.push(markDeco(s.cls).range(s.from, s.to));
    else if (s.type === "tag") out.push(tagDeco(s.color, s.chip).range(s.from, s.to));
    else out.push(lineDeco(s.cls).range(s.at));
  }
  return Decoration.set(out, true);
}

function previewField(ctx: Ctx) {
  return StateField.define<Preview>({
    create: (state) => ({ deco: buildDecorations(state, ctx.page, null, ctx), page: ctx.page, flash: null }),
    update(v, tr) {
      let page = v.page;
      let flash = v.flash === null ? null : tr.changes.mapPos(v.flash);
      let force = false;
      for (const e of tr.effects) {
        if (e.is(pageEffect)) {
          page = e.value;
          force = true;
        } else if (e.is(flashEffect)) {
          flash = e.value;
          force = true;
        } else if (e.is(refreshEffect)) force = true;
      }
      // §8.1: no decoration rebuild during an IME composition (only map); compositionend triggers a refresh.
      if (ctx.composing || tr.isUserEvent("input.type.compose")) {
        return { deco: v.deco.map(tr.changes), page, flash };
      }
      if (!force && !tr.docChanged && !tr.selection) return v;
      return { deco: buildDecorations(tr.state, page, flash, ctx), page, flash };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
}

// ---------------------------------------------------------------------------------------------

export class CodeMirrorEditor implements NotesEditor {
  readonly view: EditorView;
  private ctx: Ctx = { page: 1, composing: false, focused: false };
  private field = previewField(this.ctx);
  /** Inline AI suggestions (./inlineSuggestions.ts): handlers of the latest list, a list deferred by a composition. */
  private inlineCtx: InlineCtx = { handlers: null, composing: () => this.ctx.composing };
  private inline = inlineSuggestions(this.inlineCtx);
  private pendingInline: readonly InlineSuggestion[] | null = null;
  private readOnlyComp = new Compartment();
  private labelComp = new Compartment();
  private readOnly = false;
  private lastEmitted = "";
  private destroyed = false;
  private changeCbs = new Set<(v: string) => void>();
  private focusCbs = new Set<(f: boolean) => void>();
  private keyCbs = new Set<(e: KeyboardEvent) => void>();
  private selCbs = new Set<() => void>();
  private cleanup: Array<() => void> = [];
  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  /** Accessible name / placeholder overrides (the overall comment editor); null = the page notes texts. */
  private labelText: (() => string) | null = null;
  private placeholderText: (() => string) | null = null;

  constructor(parent: HTMLElement, opts: { page?: number; label?: () => string; placeholder?: () => string } = {}) {
    this.ctx.page = opts.page ?? 1;
    this.labelText = opts.label ?? null;
    this.placeholderText = opts.placeholder ?? null;
    this.view = new EditorView({ parent, state: this.makeState("") });
    const dom = this.view.dom;
    const content = this.view.contentDOM;
    const on = (target: EventTarget, type: string, fn: (e: any) => void, capture = false) => {
      target.addEventListener(type, fn, capture);
      this.cleanup.push(() => target.removeEventListener(type, fn, capture));
    };
    // Capture phase on the wrapper: runs before CM's own keydown handling, and also during compositions.
    on(dom, "keydown", (e: KeyboardEvent) => this.keyCbs.forEach((cb) => cb(e)), true);
    on(content, "compositionstart", () => {
      this.ctx.composing = true;
    });
    on(content, "compositionend", () => {
      this.ctx.composing = false;
      setTimeout(() => {
        this.emit();
        this.refresh();
      }, 0);
    });
    on(content, "focus", () => this.setFocused(true));
    on(content, "blur", () => this.setFocused(false));

    // Card badges depend on the review history, the document and lazily loaded page lines.
    let first = true;
    this.cleanup.push(
      effect(() => {
        recallRevision.value;
        reviewHistory.value;
        activeTags.value;
        doc.value?.sha256;
        if (first) {
          first = false;
          return;
        }
        queueMicrotask(() => this.refresh());
      }),
    );
  }

  private label(): Extension {
    return [
      EditorView.contentAttributes.of({
        "aria-label": this.labelText ? this.labelText() : t("notes.editorLabel", "Notes for page {p}", { p: this.ctx.page }),
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
      }),
      placeholder(
        this.placeholderText?.() ??
        t(
          "notes.placeholder",
          "Notes for this page (Markdown).\n\nText written here, before any quote, is a page comment: about the page as a whole.\nQuote text from the PDF (Quote button, Q) and write below the quote: that is a comment on those lines.",
        ),
      ),
    ];
  }

  private makeState(text: string): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        Prec.highest(
          keymap.of(
            ["PageDown", "PageUp", "Alt-PageDown", "Alt-PageUp"].map((key) => ({ key, run: () => true, preventDefault: true })),
          ),
        ),
        // Plain newline (textarea parity); Ctrl+Shift+Z redoes on every platform like the textarea does.
        Prec.high(
          keymap.of([
            { key: "Enter", run: insertNewline, shift: insertNewline },
            { key: "Mod-Shift-z", run: redo, preventDefault: true },
          ]),
        ),
        history(),
        // Semi-WYSIWYG: only the element being edited shows its Markdown markers; a faint band marks the cursor line.
        highlightActiveLine(),
        keymap.of([...standardKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        this.labelComp.of(this.label()),
        this.readOnlyComp.of(this.readOnlyExt()),
        this.field,
        this.inline.extension,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) this.emit();
          if (u.docChanged || u.selectionSet) this.selCbs.forEach((cb) => cb());
        }),
      ],
    });
  }

  private readOnlyExt(): Extension {
    return [EditorState.readOnly.of(this.readOnly), EditorView.editable.of(!this.readOnly)];
  }

  private setFocused(f: boolean): void {
    if (this.destroyed || this.ctx.focused === f) return;
    this.ctx.focused = f;
    this.focusCbs.forEach((cb) => cb(f));
    queueMicrotask(() => this.refresh());
  }

  private refresh(): void {
    if (this.destroyed || this.ctx.composing) return;
    const pending = this.pendingInline;
    this.pendingInline = null;
    const effects: StateEffect<unknown>[] = [refreshEffect.of(null)];
    if (pending && !sameSuggestions(this.view.state.field(this.inline.field).list, pending)) effects.push(setSuggestionsEffect.of(pending));
    this.view.dispatch({ effects });
  }

  private emit(): void {
    if (this.destroyed) return;
    const v = this.view.state.doc.toString();
    if (v === this.lastEmitted) return;
    this.lastEmitted = v;
    this.changeCbs.forEach((cb) => cb(v));
  }

  // ---- NotesEditor -------------------------------------------------------------------------------

  getValue(): string {
    return this.view.state.doc.toString();
  }

  setValue(text: string): void {
    // A fresh state also resets the undo history (same contract as the textarea) and the inline suggestions
    // (InlineSuggestions hands over the list for the new text on its next render).
    this.pendingInline = null;
    this.view.setState(this.makeState(text));
    this.lastEmitted = text;
    this.view.scrollDOM.scrollTop = 0;
  }

  setInlineSuggestions(list: readonly InlineSuggestion[], handlers: InlineHandlers): void {
    if (this.destroyed) return;
    this.inlineCtx.handlers = handlers;
    // §8.1: nothing is rebuilt during an IME composition; the list is applied when it ends (refresh).
    if (this.isComposing()) {
      this.pendingInline = list;
      return;
    }
    this.pendingInline = null;
    if (sameSuggestions(this.view.state.field(this.inline.field).list, list)) return;
    this.view.dispatch({ effects: setSuggestionsEffect.of(list) });
  }

  setPage(page: number): void {
    if (page === this.ctx.page) return;
    this.ctx.page = page;
    this.view.dispatch({ effects: [pageEffect.of(page), this.labelComp.reconfigure(this.label())] });
  }

  getCursor(): number {
    return this.view.state.selection.main.head;
  }

  setCursor(offset: number): void {
    const pos = Math.max(0, Math.min(offset, this.view.state.doc.length));
    this.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  }

  insertText(offset: number, text: string): void {
    const pos = Math.max(0, Math.min(offset, this.view.state.doc.length));
    // Its own history event: one Ctrl/Cmd+Z removes exactly this insertion (§4.5).
    this.view.dispatch({
      changes: { from: pos, insert: text },
      selection: { anchor: pos + text.length },
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    this.emit();
  }

  getSelection(): { from: number; to: number } {
    const r = this.view.state.selection.main;
    return { from: r.from, to: r.to };
  }

  replaceRange(from: number, to: number, insert: string, selFrom: number, selTo: number): void {
    const len = this.view.state.doc.length;
    const clamp = (p: number) => Math.max(0, Math.min(p, len));
    this.view.dispatch({
      changes: { from: clamp(from), to: clamp(to), insert },
      selection: { anchor: selFrom, head: selTo },
      annotations: isolateHistory.of("full"),
      userEvent: "input.format",
      scrollIntoView: true,
    });
    this.view.focus();
    this.emit();
  }

  onSelectionChange(cb: () => void): () => void {
    this.selCbs.add(cb);
    return () => this.selCbs.delete(cb);
  }

  revealQuote(from: number): void {
    const pos = Math.max(0, Math.min(from, this.view.state.doc.length));
    clearTimeout(this.flashTimer);
    this.view.dispatch({ effects: [flashEffect.of(pos), EditorView.scrollIntoView(pos, { y: "center" })] });
    this.flashTimer = setTimeout(() => {
      if (!this.destroyed) this.view.dispatch({ effects: flashEffect.of(null) });
    }, FLASH_MS);
  }

  focus(): void {
    this.view.focus();
  }

  focusAt(offset: number, focus = true): void {
    const pos = Math.max(0, Math.min(offset, this.view.state.doc.length));
    this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "nearest", yMargin: 24 }) });
    if (focus) this.view.focus();
  }

  undo(): void {
    this.view.focus();
    undo(this.view);
    this.emit();
  }

  redo(): void {
    this.view.focus();
    redo(this.view);
    this.emit();
  }

  hasFocus(): boolean {
    return this.view.hasFocus;
  }

  isComposing(): boolean {
    return this.ctx.composing || this.view.composing;
  }

  setReadOnly(readOnly: boolean): void {
    if (readOnly === this.readOnly) return;
    this.readOnly = readOnly;
    this.view.dispatch({ effects: this.readOnlyComp.reconfigure(this.readOnlyExt()) });
  }

  onChange(cb: (v: string) => void): () => void {
    this.changeCbs.add(cb);
    return () => this.changeCbs.delete(cb);
  }

  onFocusChange(cb: (f: boolean) => void): () => void {
    this.focusCbs.add(cb);
    return () => this.focusCbs.delete(cb);
  }

  onKeyDown(cb: (e: KeyboardEvent) => void): () => void {
    this.keyCbs.add(cb);
    return () => this.keyCbs.delete(cb);
  }

  commitComposition(timeoutMs = 300): Promise<void> {
    if (!this.isComposing()) return Promise.resolve();
    return new Promise((resolve) => {
      const content = this.view.contentDOM;
      let done = false;
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        content.removeEventListener("compositionend", finish);
        // Let CM read the committed DOM text before the caller reads the value.
        setTimeout(() => {
          this.ctx.composing = false;
          this.emit();
          this.refresh();
          resolve();
        }, 20);
      };
      content.addEventListener("compositionend", finish);
      timer = setTimeout(() => {
        // compositionend never came: blur -> focus commits the composition (§6).
        content.blur();
        this.view.focus();
        finish();
      }, timeoutMs);
    });
  }

  destroy(): void {
    this.destroyed = true;
    clearTimeout(this.flashTimer);
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.changeCbs.clear();
    this.focusCbs.clear();
    this.keyCbs.clear();
    this.selCbs.clear();
    this.view.destroy();
  }
}
