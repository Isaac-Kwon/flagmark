// DOM selection in the pdf.js text layer -> (item index, char offset) per page (§4.5).
//
// pdf.js TextLayer (6.5.438) creates one span ("textDiv") per non-marked-content text item, in item
// order; marked-content items become nested span.markedContent wrappers and produce no textDiv.
// Items with an empty string get a textDiv that is NOT appended to the DOM. We therefore tag each
// textDiv with its index into the original getTextContent() items array (data-pr-item) once the
// text layer is rendered, and map selections through these tags only.
import type { AnyTextItem, TextPos } from "@pdf-reviewer/core";

export const ITEM_ATTR = "data-pr-item";

/** Index of each text item (str !== undefined) among all items, i.e. textDiv k -> items index. */
export function textDivItemIndices(items: AnyTextItem[]): number[] {
  const out: number[] = [];
  items.forEach((it, i) => {
    if ((it as { str?: unknown }).str !== undefined) out.push(i);
  });
  return out;
}

/**
 * Tag the text layer spans with their item index.
 * `textDivs` (from the page view's TextHighlighter) is preferred; otherwise the DOM is walked.
 * Returns false when the DOM does not match the items (tags are then not trusted).
 */
export function tagTextLayer(
  layer: HTMLElement,
  items: AnyTextItem[],
  textDivs: HTMLElement[] | null | undefined,
): boolean {
  const idx = textDivItemIndices(items);
  if (textDivs && textDivs.length === idx.length) {
    let ok = true;
    textDivs.forEach((div, k) => {
      const item = items[idx[k]] as { str: string };
      div.setAttribute(ITEM_ATTR, String(idx[k]));
      if (div.isConnected && div.textContent !== item.str) ok = false;
    });
    if (ok) {
      layer.dataset.prTagged = "1";
      return true;
    }
  }
  // Fallback: DOM spans in document order == items with non-empty str, in order.
  const nonEmpty = idx.filter((i) => (items[i] as { str: string }).str !== "");
  const spans = Array.from(layer.querySelectorAll<HTMLElement>("span")).filter(
    (s) => !s.classList.contains("markedContent") && !s.parentElement?.closest("span:not(.markedContent)"),
  );
  if (spans.length !== nonEmpty.length) {
    delete layer.dataset.prTagged;
    return false;
  }
  for (let k = 0; k < spans.length; k++) {
    if (spans[k].textContent !== (items[nonEmpty[k]] as { str: string }).str) {
      delete layer.dataset.prTagged;
      return false;
    }
    spans[k].setAttribute(ITEM_ATTR, String(nonEmpty[k]));
  }
  layer.dataset.prTagged = "1";
  return true;
}

export interface PageSelection {
  page: number;
  start: TextPos;
  end: TextPos;
}

/** Character offset of the boundary point (node, offset) within `span`'s text. */
function offsetWithin(span: HTMLElement, node: Node, offset: number): number {
  const r = document.createRange();
  r.setStart(span, 0);
  r.setEnd(node, offset);
  // Only used to count UTF-16 units of the span's own text nodes (equal to item.str), never as quote text.
  return r.toString().length;
}

function pageOfLayer(layer: Element): number {
  const pageDiv = layer.closest<HTMLElement>(".page[data-page-number]");
  return pageDiv ? Number(pageDiv.dataset.pageNumber) : NaN;
}

/** True if the range touches any text layer inside `root`. */
export function rangeInTextLayer(range: Range, root: HTMLElement): boolean {
  for (const layer of root.querySelectorAll(".page .textLayer")) {
    if (range.intersectsNode(layer)) return true;
  }
  return false;
}

/**
 * Split a DOM range into per-page (start, end) text positions, in page order.
 * Pages whose text layer is not tagged yet, or where the range covers no text, are skipped.
 */
export function rangeToPageSelections(range: Range, root: HTMLElement): PageSelection[] {
  const out: PageSelection[] = [];
  for (const layer of root.querySelectorAll<HTMLElement>(".page .textLayer")) {
    if (!range.intersectsNode(layer) || layer.dataset.prTagged !== "1") continue;
    const page = pageOfLayer(layer);
    if (!Number.isFinite(page)) continue;
    const spans = Array.from(layer.querySelectorAll<HTMLElement>(`span[${ITEM_ATTR}]`)).filter(
      (s) => s.textContent !== "" && range.intersectsNode(s),
    );
    if (spans.length === 0) continue;
    let first = 0;
    let last = spans.length - 1;
    const startOf = (k: number) =>
      spans[k].contains(range.startContainer) ? offsetWithin(spans[k], range.startContainer, range.startOffset) : 0;
    const endOf = (k: number) =>
      spans[k].contains(range.endContainer)
        ? offsetWithin(spans[k], range.endContainer, range.endOffset)
        : spans[k].textContent!.length;
    // Drop a first span the range merely touches at its end, and a last span touched at its start.
    while (first < last && startOf(first) >= spans[first].textContent!.length) first++;
    while (last > first && endOf(last) <= 0) last--;
    const sOff = startOf(first);
    const eOff = endOf(last);
    if (first === last && eOff <= sOff) continue;
    out.push({
      page,
      start: { item: Number(spans[first].getAttribute(ITEM_ATTR)), offset: sOff },
      end: { item: Number(spans[last].getAttribute(ITEM_ATTR)), offset: eOff },
    });
  }
  out.sort((a, b) => a.page - b.page);
  return out;
}
