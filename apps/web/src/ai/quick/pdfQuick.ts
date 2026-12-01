// AI quick menu for the PDF pane: right-click on PDF text and the "AI" button next to a selection.
import { t } from "../../app/i18n";
import { currentPage } from "../../app/state";
import { quoteSelection, selectionQuoteTargets, textLayerSelectionRange } from "../../pdf/quote";
import { can, startAsk, startCheck, startDraftForPage, startTranslate, startTranslateTo, translateToLabel, type QuoteTarget } from "../entry";
import { translateTargets } from "../store";
import { openQuickMenu, type QuickItem } from "./QuickMenu";

/**
 * One QuoteTarget for the selection. A selection over several pages gives one target: the first page, the texts
 * of all parts joined by a blank line, and no line range (it would only describe the first part).
 */
async function selectionTarget(root: HTMLElement): Promise<QuoteTarget | null> {
  const quotes = await selectionQuoteTargets(root);
  if (quotes.length === 0) return null;
  if (quotes.length === 1) return { page: quotes[0].page, lines: quotes[0].lines ?? null, text: quotes[0].text };
  return { page: quotes[0].page, lines: null, text: quotes.map((q) => q.text).join("\n\n") };
}

function withTarget(root: HTMLElement, run: (q: QuoteTarget) => void): () => void {
  return () => void selectionTarget(root).then((q) => q && run(q));
}

function copyText(text: string): void {
  try {
    void navigator.clipboard.writeText(text);
  } catch {
    /* clipboard unavailable */
  }
}

/** Open the AI menu for the PDF at viewport point (x, y). `root` = the PDF scroll container. */
export function openPdfQuickMenu(x: number, y: number, root: HTMLElement): void {
  const sel = textLayerSelectionRange(root) ? (document.getSelection()?.toString() ?? "") : "";
  const hasSel = sel.trim() !== "";
  const ask = hasSel && can.askQuote();
  const items: QuickItem[] = [];
  if (hasSel) {
    items.push(
      { label: t("ai.quick.explain", "Explain"), action: "explain", disabled: !ask, run: withTarget(root, (q) => startAsk("explain", q)) },
      ...translateTargets.value.map(
        (code): QuickItem => ({ label: translateToLabel(code), action: "translate-to", disabled: !ask, run: withTarget(root, (q) => startTranslateTo(code, q)) }),
      ),
      {
        label: translateTargets.value.length ? t("ai.quick.translateOther", "Translate (other)…") : t("ai.quick.translate2", "Translate…"),
        action: "translate",
        disabled: !ask,
        run: withTarget(root, (q) => startTranslate(q)),
      },
      { label: t("ai.quick.askAbout", "Ask about this…"), action: "ask", disabled: !ask, run: withTarget(root, (q) => startAsk(undefined, q)) },
      { separator: true },
      { label: t("pdf.quote", "Quote"), shortcut: "Q", action: "quote", run: () => void quoteSelection(root) },
      { label: t("ai.quick.copy", "Copy"), action: "copy", run: () => copyText(sel) },
      { separator: true },
    );
  }
  const page = currentPage.peek().page;
  items.push(
    { label: t("ai.quick.draftPage", "Suggest comments for this page"), action: "draft-page", disabled: !can.draft(), run: () => startDraftForPage(page) },
    { label: t("ai.quick.check", "Check comments against this PDF…"), action: "check", disabled: !can.check(), run: () => startCheck() },
  );
  openQuickMenu(x, y, items);
}
