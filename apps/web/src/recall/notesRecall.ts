// Recall on the Notes side (§8.1): card clicks ask the PDF to highlight, margin-marker clicks ("reveal")
// switch the Notes page and scroll the editor to the quote block, and the "position uncertain" check.
import { signal } from "@preact/signals";
import { parseNote, type QuoteHead } from "@pdf-reviewer/core";
import { doc, history } from "../app/state";
import { getPageLines, lineCacheDoc, peekPageLines } from "../pdf/lineCache";
import { getEditor, goToPage } from "../notes/controller";
import { onRecall, sendRecall } from "./bus";
import { quoteFoundOnPage } from "./match";

/** Bumped when data behind isQuoteUncertain() became available (pretty editor refreshes its cards). */
export const recallRevision = signal(0);

/** Card header clicked: show the quote in the PDF (whichever window shows it). */
export function recallCard(page: number, head: QuoteHead, text: string): void {
  sendRecall({ kind: "highlight", page, lines: head.line, area: head.area, text });
}

/** True when the review's history mentions another PDF hash (the review was written for another edition). */
function otherEdition(): boolean {
  const d = doc.peek();
  if (!d) return false;
  const sha = d.sha256.toLowerCase();
  return history.peek().some((h) => !!h.hash8 && !sha.startsWith(h.hash8.toLowerCase()));
}

const pendingPages = new Set<number>();

/**
 * "Position uncertain" (§8.1): the review was exported for a different PDF AND the quote text is not found on
 * the card's page. Needs the page's line model; when it is not cached yet it is loaded in the background and
 * recallRevision is bumped. Without a PDF in this window (detached Notes) nothing can be checked -> false.
 */
export function isQuoteUncertain(page: number, text: string): boolean {
  if (!text.trim() || !otherEdition() || !lineCacheDoc.peek()) return false;
  const entry = peekPageLines(page);
  if (!entry) {
    if (!pendingPages.has(page)) {
      pendingPages.add(page);
      getPageLines(page).then(
        () => {
          pendingPages.delete(page);
          recallRevision.value++;
        },
        () => pendingPages.delete(page),
      );
    }
    return false;
  }
  return !quoteFoundOnPage(entry.pageLines, text, entry.items);
}

/** Offsets of the quote block to reveal: re-parsed from the current text (recall data is never stored). */
export function findQuoteBlock(
  text: string,
  headLine: number,
  head: string,
): { from: number; headEnd: number; to: number } | null {
  const st = parseNote(text);
  const q =
    st.quotes.find((x) => x.headLine === headLine && x.head.raw === head) ??
    st.quotes.find((x) => x.head.raw === head) ??
    st.quotes.find((x) => x.headLine === headLine);
  if (!q) return null;
  let from = 0;
  for (let i = 0; i < q.headLine; i++) from += st.lines[i].length + 1;
  let to = from;
  for (let i = q.headLine; i <= q.endLine; i++) to += st.lines[i].length + (i < q.endLine ? 1 : 0);
  return { from, headEnd: from + st.lines[q.headLine].length, to };
}

/** Handle "reveal" requests in the window that shows the Notes pane. Returns an unregister function. */
export function installNotesReveal(): () => void {
  return onRecall("reveal", (m) => {
    void (async () => {
      await goToPage(m.page, "quote");
      const ed = getEditor();
      if (!ed) return;
      const block = findQuoteBlock(ed.getValue(), m.headLine, m.head);
      if (block) ed.revealQuote?.(block.from, block.headEnd, block.to);
    })();
  });
}
