// Formatted full view (§8 full view, §8.1 look): a read-only CodeMirror 6 view of the exported review text with
// the live-preview decorations of every page section (fullViewPreview.ts). Lazily imported by notes/FullView.tsx
// (lands next to the pretty editor, `vendor-codemirror` chunk, §12.3).
//
// The document is exactly the copy/save output (§4.1); decorations only change how it looks, so selecting and
// copying text still yields the Markdown. Page boundaries render as heading rows with a "Go to page" action; the
// current page's section is highlighted. Text updates are applied as one minimal change so the scroll position
// survives typing in the per-page editor.
import { EditorState, StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import type { QuoteHead } from "@pdf-reviewer/core";
import { t } from "../app/i18n";
import { isQuoteUncertain } from "../recall/notesRecall";
import { locatePage, type FullViewSection } from "../notes/fullViewSections";
import { blockGap, CardWidget, el, type CardBehavior } from "./cards";
import { TaskWidget } from "./taskWidget";
import { computeFullViewPreview, type FullViewPreview } from "./fullViewPreview";
import { tagDeco } from "./tagDeco";
import { effect } from "@preact/signals";
import { activeTags } from "../notes/tagStore";
import "./cm.css";

export interface FullViewEditorOptions {
  /** "Go to page" from a page heading (or a quote card head). */
  onGoTo(page: number): void;
  /** Quote card head clicked (go to the page and recall the quote in the PDF). */
  onCard(page: number, card: { head: QuoteHead; text: string }): void;
}

const currentEffect = StateEffect.define<number | null>();
const refreshEffect = StateEffect.define<null>();
/** The review tags changed (Settings ▸ Tags): recompute the model. */
const tagsEffect = StateEffect.define<null>();

interface ViewState {
  model: FullViewPreview;
  current: number | null;
  deco: DecorationSet;
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** Same 24x24 stroked icon style as app/Icon.tsx (no innerHTML). */
function svgIcon(d: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon icon--sm");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}
const ARROW_RIGHT = "M5 12h14 M13 6l6 6-6 6";

class PageHeadWidget extends WidgetType {
  constructor(
    readonly page: number,
    readonly current: boolean,
    readonly onGoTo: (page: number) => void,
  ) {
    super();
  }
  eq(o: PageHeadWidget): boolean {
    return o.page === this.page && o.current === this.current && o.onGoTo === this.onGoTo;
  }
  get estimatedHeight(): number {
    return 40;
  }
  toDOM(): HTMLElement {
    const root = el("div", this.current ? "cm-fv-page is-current" : "cm-fv-page");
    root.dataset.page = String(this.page);
    const go = (e: Event) => {
      e.preventDefault();
      this.onGoTo(this.page);
    };
    const label = el("button", "cm-fv-page-label", `${this.page}p`);
    label.type = "button";
    label.title = t("fullView.goToPage", "Go to page {p}", { p: this.page });
    label.addEventListener("click", go);
    root.append(label);
    root.append(el("span", "cm-fv-page-rule"));
    const btn = el("button", "btn btn--ghost btn--sm cm-fv-goto");
    btn.type = "button";
    btn.dataset.testid = "fv-goto";
    btn.dataset.page = String(this.page);
    btn.setAttribute("aria-label", t("fullView.goToPage", "Go to page {p}", { p: this.page }));
    btn.title = btn.getAttribute("aria-label")!;
    btn.append(el("span", "btn-text", t("fullView.goTo", "Go to page")), svgIcon(ARROW_RIGHT));
    btn.addEventListener("click", go);
    root.append(btn);
    // Keep CodeMirror from turning a click on the row into a selection change.
    root.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button")) e.preventDefault();
    });
    return blockGap(root, "cm-fv-page-wrap");
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const hr = el("div", "cm-fv-rule");
    hr.setAttribute("aria-hidden", "true");
    return hr;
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
const rule = Decoration.replace({ widget: new RuleWidget(), block: true });
const hide = Decoration.replace({});
const taskOn = Decoration.replace({ widget: new TaskWidget(true, false) });
const taskOff = Decoration.replace({ widget: new TaskWidget(false, false) });
const markCache = new Map<string, Decoration>();
const lineCache = new Map<string, Decoration>();
const markDeco = (cls: string) => markCache.get(cls) ?? (markCache.set(cls, Decoration.mark({ class: cls })), markCache.get(cls)!);
const lineDeco = (cls: string) => lineCache.get(cls) ?? (lineCache.set(cls, Decoration.line({ class: cls })), lineCache.get(cls)!);

function build(_state: EditorState, model: FullViewPreview, current: number | null, opts: FullViewEditorOptions, cards: CardBehavior): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const h of model.pageHeads) {
    out.push(Decoration.replace({ widget: new PageHeadWidget(h.page, h.page === current, opts.onGoTo), block: true }).range(h.from, h.to));
  }
  for (const r of model.rules) out.push(rule.range(r.from, r.to));
  for (const c of model.cards) {
    out.push(Decoration.replace({ widget: new CardWidget(c, c.page, isQuoteUncertain(c.page, c.text), false, cards), block: true }).range(c.from, c.to));
  }
  for (const s of model.inline) {
    if (s.type === "hide") out.push(hide.range(s.from, s.to));
    else if (s.type === "bullet") out.push(bullet.range(s.from, s.to));
    else if (s.type === "task") out.push((s.checked ? taskOn : taskOff).range(s.from, s.to));
    else if (s.type === "mark") out.push(markDeco(s.cls).range(s.from, s.to));
    else if (s.type === "tag") out.push(tagDeco(s.color, s.chip).range(s.from, s.to));
    else out.push(lineDeco(s.cls).range(s.at));
  }
  // The current page is marked on its heading row (PageHeadWidget.current). A band over the body lines would be
  // broken by block widgets (quote cards), so the row carries the highlight alone.
  return Decoration.set(out, true);
}

export class FullViewEditor {
  readonly view: EditorView;
  private destroyed = false;
  private cards: CardBehavior;
  private field: StateField<ViewState>;
  private offTags: () => void = () => {};

  constructor(
    parent: HTMLElement,
    private opts: FullViewEditorOptions,
    init: { text: string; current: number | null },
  ) {
    this.cards = { onHead: (page, card) => opts.onCard(page, card), editable: false };
    const field = StateField.define<ViewState>({
      create: (state) => {
        const model = computeFullViewPreview(state.doc.toString(), activeTags.peek());
        return { model, current: init.current, deco: build(state, model, init.current, opts, this.cards) };
      },
      update: (v, tr) => {
        let current = v.current;
        let force = false;
        let remodel = tr.docChanged;
        for (const e of tr.effects) {
          if (e.is(currentEffect)) {
            current = e.value;
            force = true;
          } else if (e.is(refreshEffect)) force = true;
          else if (e.is(tagsEffect)) remodel = true;
        }
        if (!remodel && !force) return v;
        const model = remodel ? computeFullViewPreview(tr.state.doc.toString(), activeTags.peek()) : v.model;
        return { model, current, deco: build(tr.state, model, current, opts, this.cards) };
      },
      provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
    });
    this.field = field;
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        doc: init.text,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          // Focusable although read-only, so the keyboard can reach and scroll it (Ctrl+Alt+Left / Right, app/paneFocus.ts).
          EditorView.contentAttributes.of({ "aria-label": t("full.title", "Full view"), spellcheck: "false", tabindex: "0" }),
          field,
        ],
      }),
    });
    let first = true;
    this.offTags = effect(() => {
      activeTags.value;
      if (first) {
        first = false;
        return;
      }
      queueMicrotask(() => {
        if (!this.destroyed) this.view.dispatch({ effects: tagsEffect.of(null) });
      });
    });
  }

  private get model(): FullViewPreview {
    return this.view.state.field(this.field).model;
  }

  get sections(): FullViewSection[] {
    return this.model.sections;
  }

  /** Replace the text with one minimal change (keeps the scroll position while the notes are being typed). */
  setText(text: string): void {
    if (this.destroyed) return;
    const cur = this.view.state.doc.toString();
    if (cur === text) return;
    let a = 0;
    const max = Math.min(cur.length, text.length);
    while (a < max && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
    this.view.dispatch({ changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) } });
  }

  setCurrent(page: number | null): void {
    if (this.destroyed || this.view.state.field(this.field).current === page) return;
    this.view.dispatch({ effects: currentEffect.of(page) });
  }

  /** Card badges depend on lazily loaded page lines (recallRevision). */
  refresh(): void {
    if (!this.destroyed) this.view.dispatch({ effects: refreshEffect.of(null) });
  }

  /** Scroll page `page`'s section (or where it would be) to the top. Returns whether the page has notes. */
  scrollToPage(page: number): boolean {
    if (this.destroyed) return false;
    const { index, exact } = locatePage(this.model.sections, page);
    const sec = this.model.sections[index];
    if (!sec) return false;
    this.view.dispatch({ effects: EditorView.scrollIntoView(Math.min(sec.from, this.view.state.doc.length), { y: "start", yMargin: 4 }) });
    return exact;
  }

  destroy(): void {
    this.destroyed = true;
    this.offTags();
    this.view.destroy();
  }
}
