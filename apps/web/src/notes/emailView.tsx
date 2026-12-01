// Email version (File ▸ Email version…, and a button in the Full view dialog): the whole review as plain text for
// an email to the author (core/email.ts). Locations use the line numbers PRINTED in the PDF when it was typeset
// with LaTeX `lineno` (detected per page), otherwise the quote alone. Copying it is not an export: the review
// file's history and "unexported changes" state are untouched.
import { signal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  detectPrintedLines,
  formatEmailReview,
  parseNote,
  printedRangeForQuote,
  type LineRange,
  type PageNotes,
  type PrintedLines,
  type QuoteHead,
} from "@pdf-reviewer/core";
import { doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { getActivePdf, getPageLines, type PageLinesEntry } from "../pdf/lineCache";
import { openDialog } from "./dialog";
import { copyText } from "./exporting";

/** Options, kept for the session. */
const usePrinted = signal(true);
const shorten = signal(true);
const MAX_QUOTE = 160;

interface PrintedScan {
  /** False when this window has no PDF loaded (e.g. a detached Notes window). */
  pdfAvailable: boolean;
  /** Pages with quotes that were scanned, and those where printed line numbers were found. */
  scanned: number[];
  found: number[];
  lookup: (page: number, head: QuoteHead, text: string) => LineRange | null;
}

const detectCache = new Map<string, PrintedLines | null>();

/** Detect printed line numbers on every page that has a line quote, and build a synchronous lookup. */
async function scanPrinted(all: PageNotes): Promise<PrintedScan> {
  const active = getActivePdf();
  const d = doc.peek();
  const none: PrintedScan = { pdfAvailable: false, scanned: [], found: [], lookup: () => null };
  if (!active || !d || active.sha256 !== d.sha256) return none;
  const numPages = active.pdf.numPages;
  const entries = new Map<number, { entry: PageLinesEntry; pl: PrintedLines }>();
  const scanned: number[] = [];
  for (const [page, note] of all) {
    if (page < 1 || page > numPages || !note.trim()) continue;
    if (!parseNote(note).comments.some((c) => c.quote.head.line)) continue;
    scanned.push(page);
    try {
      const entry = await getPageLines(page);
      const k = `${active.sha256}:${page}`;
      if (!detectCache.has(k)) detectCache.set(k, detectPrintedLines(entry.items, entry.viewport));
      const pl = detectCache.get(k);
      if (pl) entries.set(page, { entry, pl });
    } catch (err) {
      console.warn("email view: page", page, err);
    }
  }
  return {
    pdfAvailable: true,
    scanned: scanned.sort((a, b) => a - b),
    found: [...entries.keys()].sort((a, b) => a - b),
    lookup: (page, head, text) => {
      const e = entries.get(page);
      if (!e || !head.line) return null;
      return printedRangeForQuote(e.entry.items, e.entry.viewport, e.entry.pageLines, e.pl, head.line, text);
    },
  };
}

function EmailView(props: { close: () => void }) {
  const all = notes.value;
  const [scan, setScan] = useState<PrintedScan | null>(null);
  useEffect(() => {
    let live = true;
    void scanPrinted(all).then((s) => live && setScan(s));
    return () => {
      live = false;
    };
  }, [all]);

  const printedOn = usePrinted.value && !!scan && scan.found.length > 0;
  const text = useMemo(
    () =>
      formatEmailReview(all, {
        printedLines: scan?.lookup,
        showPrintedLines: printedOn,
        maxQuoteLength: shorten.value ? MAX_QUOTE : 0,
      }),
    [all, scan, printedOn, shorten.value],
  );

  let status: string;
  if (!scan) status = t("email.scanning", "Looking for printed line numbers…");
  else if (!scan.pdfAvailable) status = t("email.noPdf", "Printed line numbers need the PDF in this window. Comments are located by page and quote.");
  else if (scan.found.length === 0)
    status = t("email.noLineno", "No printed line numbers (LaTeX lineno) found. Comments are located by page and quote.");
  else
    status = t("email.found", "Printed line numbers found on {n} of {m} pages with quotes.", {
      n: scan.found.length,
      m: scan.scanned.length,
    });

  const copy = async () => {
    if (!text) return;
    if (await copyText(text)) {
      showStatus(t("email.copied", "Copied the email version."));
      props.close();
    } else {
      showStatus(t("export.copyFailed", "Could not copy to the clipboard."), "error");
    }
  };

  return (
    <div class="email-view" data-testid="email-view">
      <p class="dlg-note">
        {t("email.intro", "Plain text to paste into an email to the author: page, printed line numbers when the PDF has them, the quote, then your comment. Copying this does not count as an export.")}
      </p>
      <div class="email-options">
        <label>
          <input
            type="checkbox"
            data-testid="email-printed"
            checked={usePrinted.value}
            disabled={!scan || scan.found.length === 0}
            onChange={(e) => (usePrinted.value = (e.currentTarget as HTMLInputElement).checked)}
          />{" "}
          {t("email.usePrinted", "Use the PDF's printed line numbers")}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="email-shorten"
            checked={shorten.value}
            onChange={(e) => (shorten.value = (e.currentTarget as HTMLInputElement).checked)}
          />{" "}
          {t("email.shorten", "Shorten long quotes")}
        </label>
      </div>
      <p class="dlg-note email-status" data-testid="email-status" aria-live="polite">
        {status}
      </p>
      <textarea
        class="email-text"
        data-testid="email-text"
        readOnly
        value={text || t("email.empty", "No notes yet.")}
        aria-label={t("email.title", "Email version")}
      />
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.close", "Close")}
        </button>
        <button type="button" class="btn btn--primary" data-autofocus data-testid="email-copy" disabled={!text} onClick={() => void copy()}>
          {t("notes.copy", "Copy")}
        </button>
      </div>
    </div>
  );
}

export function openEmailView(): void {
  void openDialog<void>(t("email.title", "Email version"), (close) => <EmailView close={() => close(null)} />, { wide: true });
}
