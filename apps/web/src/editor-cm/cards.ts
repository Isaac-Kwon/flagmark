// Quote card widget (§8.1), shared by the Formatted per-page editor (CodeMirrorEditor.ts) and the Formatted full
// view (FullViewEditor.ts). DOM APIs only, never innerHTML (§7.2).
import { WidgetType, type EditorView } from "@codemirror/view";
import { t } from "../app/i18n";
import type { CardSpec } from "./livePreview";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Outer box for a block widget whose vertical spacing comes from `cls` padding. CodeMirror measures a block
 * widget's border box, so vertical margins on the widget root are not counted in its height map: positions below
 * drift, and vertical cursor motion (which scans the height map to skip widgets) jumps over the lines next to it.
 */
export function blockGap(inner: HTMLElement, cls: string): HTMLElement {
  const wrap = el("div", cls);
  wrap.append(inner);
  return wrap;
}

export interface CardBehavior {
  /** Card head clicked (the editor: recall in the PDF; the full view: go to the page and recall). */
  onHead(page: number, card: CardSpec): void;
  /** Clicking the quote body opens the block for editing (editor only; the full view is read-only). */
  editable: boolean;
}

export class CardWidget extends WidgetType {
  constructor(
    readonly card: CardSpec,
    readonly page: number,
    readonly uncertain: boolean,
    readonly flash: boolean,
    readonly behavior: CardBehavior,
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
      o.flash === this.flash &&
      o.behavior === this.behavior
    );
  }

  get estimatedHeight(): number {
    const lines = this.card.text.split("\n").length + (this.card.latex ? this.card.latex.split("\n").length : 0);
    return 34 + lines * 21;
  }

  toDOM(view: EditorView): HTMLElement {
    const { card, page, behavior } = this;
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
      const kind = i === 0 ? "page" : /^(line|area|src)/.exec(f)?.[1] ?? "other";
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
      behavior.onHead(page, card);
    });
    root.append(head);

    const body = el("div", "cm-quote-card-body", card.text);
    root.append(body);
    if (card.latex !== undefined) root.append(el("div", "cm-quote-card-latex", card.latex));

    const wrap = blockGap(root, "cm-quote-card-wrap");
    if (behavior.editable) {
      // Clicking the quote itself opens the block for editing: caret on the first quote line.
      const edit = (e: MouseEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        let pos: number;
        try {
          pos = view.posAtDOM(wrap);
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
    } else {
      root.classList.add("cm-quote-card--view");
    }
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}
