// Selection -> quote(s) -> actions.insertQuote (§4.5). The quote text comes from extractQuote on the
// §4.4 line model, never from Selection.toString().
import { extractQuote } from "@pdf-reviewer/core";
import { actions, type QuoteRequest } from "../app/actions";
import { setCurrentPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { getPageLines, peekPageLines, type PageLinesEntry } from "./lineCache";
import { rangeInTextLayer, rangeToPageSelections, type PageSelection } from "./selection";
import { synctexSrcFor } from "../synctex";

/** Current selection range if it lies (at least partly) in a text layer under `root`. */
export function textLayerSelectionRange(root: HTMLElement): Range | null {
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  return rangeInTextLayer(range, root) ? range : null;
}

function buildQuotes(parts: PageSelection[], entries: PageLinesEntry[]): QuoteRequest[] {
  const out: QuoteRequest[] = [];
  parts.forEach((part, i) => {
    const q = extractQuote(entries[i].items, entries[i].pageLines, part.start, part.end);
    if (q.text.trim() === "") return;
    out.push(withSynctexSrc({ page: part.page, lines: q.lines, text: q.text }, part, entries[i]));
  });
  return out;
}

function deliver(quotes: QuoteRequest[]): void {
  // Insert later pages first so the first page ends up shown in Notes (§4.5: "first page shown").
  for (let i = quotes.length - 1; i >= 0; i--) actions.insertQuote(quotes[i]);
  setCurrentPage(quotes[0].page, "quote");
}

/**
 * Quotes (page, §4.4 lines, text) for the current text-layer selection, one per page. No side effects: the
 * selection stays, nothing is inserted. `null` = the line models could not be built (an error was shown).
 * Runs without awaiting when the line models are cached.
 */
async function buildSelectionQuotes(root: HTMLElement): Promise<QuoteRequest[] | null> {
  const range = textLayerSelectionRange(root);
  if (!range) return [];
  const parts = rangeToPageSelections(range, root);
  if (parts.length === 0) return [];
  try {
    const cached = parts.map((p) => peekPageLines(p.page));
    const entries = cached.every(Boolean)
      ? (cached as PageLinesEntry[])
      : await Promise.all(parts.map((p) => getPageLines(p.page)));
    return buildQuotes(parts, entries);
  } catch (e) {
    console.error("[pdf] quote failed", e);
    showStatus(t("pdf.quote.failed", "Could not build the quote: {msg}", { msg: String((e as Error)?.message ?? e) }), "error");
    return null;
  }
}

/** Quotes of the current selection without inserting them (AI quick access). Empty when nothing is quotable. */
export async function selectionQuoteTargets(root: HTMLElement): Promise<QuoteRequest[]> {
  return (await buildSelectionQuotes(root)) ?? [];
}

/**
 * Quote the current text layer selection. Runs synchronously (inside the user gesture) when the
 * line models are cached; otherwise awaits them. Returns the inserted quotes (empty on failure).
 */
export async function quoteSelection(root: HTMLElement): Promise<QuoteRequest[]> {
  if (!textLayerSelectionRange(root)) return [];
  const quotes = await buildSelectionQuotes(root);
  if (quotes === null) return [];
  if (quotes.length === 0) {
    showStatus(t("pdf.quote.nothing", "No quotable text in the selection."), "error");
    return [];
  }
  document.getSelection()?.removeAllRanges();
  deliver(quotes);
  return quotes;
}

// --- SyncTeX hook (§10.1 / §10.3 first bullet; owned by ../synctex). Adds `src` when a verified
// .synctex.gz is loaded for this document; otherwise the quote is returned unchanged (field omitted).
function withSynctexSrc(q: QuoteRequest, part: PageSelection, entry: PageLinesEntry): QuoteRequest {
  const src = synctexSrcFor(part.page, entry, part.start, part.end);
  return src ? { ...q, src } : q;
}
