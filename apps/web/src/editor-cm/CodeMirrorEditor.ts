// Pretty editing mode (§8.1): a CodeMirror 6 live-preview implementation of NotesEditor. Lazily imported by
// the Notes pane (its CodeMirror dependencies land in the `vendor-codemirror` chunk, §12.3).
//
// The document is always the plain Markdown note: decorations only change how it looks, so the output stays
// byte-identical to plain mode for the same edits. Deliberate choices for that:
//   * Enter inserts a bare "\n" (no auto-indent, no list continuation), Tab is left to the browser (focus move),
//     no bracket closing, no language-specific input rules.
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
import { computeLivePreview, type CardSpec } from "./livePreview";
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
// Widgets (DOM APIs only, never innerHTML: §7.2)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

class CardWidget extends WidgetType {
  constructor(
    readonly card: CardSpec,
    readonly page: number,
    readonly uncertain: boolean,
    readonly flash: boolean,
  ) {
    super();
  }

  eq(o: CardWidget): boolean {
    return (
      o.page === this.page &&
      o.card.head.raw === this.card.head.raw &&
      o.card.text === this.card.text &&
      o.card.latex === this.card.latex &&
      o.uncertain === this.uncertain &&
      o.flash === this.flash
    );
  }

  get estimatedHeight(): number {
    const lines = this.card.text.split("\n").length + (this.card.latex ? this.card.latex.split("\n").length : 0);
    return 34 + lines * 21;
  }

  toDOM(view: EditorView): HTMLElement {
    const { card, page } = this;
    const root = el("div", this.flash ? "cm-quote-card cm-quote-card--flash" : "cm-quote-card");
    root.dataset.page = String(page);

    const head = el("div", "cm-quote-card-head");
    const showLabel = t("recall.showInPdf", "Show in PDF");
    head.title = showLabel;
    head.setAttribute("role", "button");
    head.setAttribute("aria-label", `${page}p · ${card.head.fields.join(" · ")} · ${showLabel}`);
    // Chips (page, line, area, src). The " · " separators stay in the text (tests, copy) but are not drawn.
    const ref = el("span", "cm-quote-card-ref");
    [`${page}p`, ...card.head.fields].forEach((f, i) => {
      if (i > 0) ref.append(el("span", "cm-quote-card-sep", " · "));
      const kind = i === 0 ? "page" : /^(line|area|src)/.exec(f)?.[1] ?? "other";
      ref.append(el("span", `cm-quote-card-chip cm-quote-card-chip--${kind}`, f));
    });
    head.append(ref);
    if (this.uncertain) {
      const badge = el("span", "badge badge--warn cm-quote-card-badge", t("recall.uncertain", "Position uncertain"));
      badge.title = t(
        "recall.uncertainTitle",
        "This review was written for a different PDF and the quoted text was not found on this page.",
      );
      head.append(badge);
    }
    // mousedown: keep the editor's focus/selection as they are; click: recall (§8.1 card -> PDF).
    head.addEventListener("mousedown", (e) => e.preventDefault());
    head.addEventListener("click", (e) => {
      e.preventDefault();
      recallCard(page, card.head, card.text);
    });
    root.append(head);

    const body = el("div", "cm-quote-card-body", card.text);
    root.append(body);
    if (card.latex !== undefined) root.append(el("div", "cm-quote-card-latex", card.latex));

    // Clicking the quote itself opens the block for editing: caret on the first quote line.
    const edit = (e: MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      let pos: number;
      try {
        pos = view.posAtDOM(root);
      } catch {
        return;
      }
      const d = view.state.doc;
      const line = d.lineAt(Math.min(pos, d.length));
      const target = d.line(Math.min(line.number + 2, d.lines));
      view.dispatch({ selection: { anchor: Math.min(target.to, target.from) } });
      view.focus();
    };
    body.addEventListener("mousedown", edit);
    root.querySelector(".cm-quote-card-latex")?.addEventListener("mousedown", edit as EventListener);
    return root;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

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
const markCache = new Map<string, Decoration>();
const lineCache = new Map<string, Decoration>();
const markDeco = (cls: string) => markCache.get(cls) ?? (markCache.set(cls, Decoration.mark({ class: cls })), markCache.get(cls)!);
const lineDeco = (cls: string) => lineCache.get(cls) ?? (lineCache.set(cls, Decoration.line({ class: cls })), lineCache.get(cls)!);

function buildDecorations(state: EditorState, page: number, flash: number | null, ctx: Ctx): DecorationSet {
  // Unfocused editor: render everything (the stored caret would otherwise keep the first block raw).
  const sels = ctx.focused ? state.selection.ranges.map((r) => ({ from: r.from, to: r.to })) : [];
  const lp = computeLivePreview(state.doc.toString(), sels);
  const out: Range<Decoration>[] = [];
  for (const c of lp.cards) {
    const widget = new CardWidget(c, page, isQuoteUncertain(page, c.text), flash !== null && flash >= c.from && flash <= c.to);
    out.push(Decoration.replace({ widget, block: true }).range(c.from, c.to));
  }
  for (const s of lp.inline) {
    if (s.type === "hide") out.push(hide.range(s.from, s.to));
    else if (s.type === "bullet") out.push(bullet.range(s.from, s.to));
    else if (s.type === "mark") out.push(markDeco(s.cls).range(s.from, s.to));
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
  private readOnlyComp = new Compartment();
  private labelComp = new Compartment();
  private readOnly = false;
  private lastEmitted = "";
  private destroyed = false;
  private changeCbs = new Set<(v: string) => void>();
  private focusCbs = new Set<(f: boolean) => void>();
  private keyCbs = new Set<(e: KeyboardEvent) => void>();
  private cleanup: Array<() => void> = [];
  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(parent: HTMLElement, opts: { page?: number } = {}) {
    this.ctx.page = opts.page ?? 1;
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
        "aria-label": t("notes.editorLabel", "Notes for page {p}", { p: this.ctx.page }),
        spellcheck: "false",
        autocorrect: "off",
        autocapitalize: "off",
      }),
      placeholder(t("notes.placeholder", "Notes for this page (Markdown)")),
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
        // The cursor line is shown raw (Markdown markers visible); a faint band marks it (cm.css .cm-activeLine).
        highlightActiveLine(),
        keymap.of([...standardKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        this.labelComp.of(this.label()),
        this.readOnlyComp.of(this.readOnlyExt()),
        this.field,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) this.emit();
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
    this.view.dispatch({ effects: refreshEffect.of(null) });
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
    // A fresh state also resets the undo history (same contract as the textarea).
    this.view.setState(this.makeState(text));
    this.lastEmitted = text;
    this.view.scrollDOM.scrollTop = 0;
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
    this.view.destroy();
  }
}
