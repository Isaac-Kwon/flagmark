// Email version (File ▸ Email version…, and a button in the Full view dialog): the whole review as plain text for
// an email to the author (core/email.ts). Locations use the line numbers PRINTED in the PDF when it was typeset
// with LaTeX `lineno` (detected per page), otherwise the quote alone. Copying it is not an export: the review
// file's history and "unexported changes" state are untouched.
//
// The format is the user's (core/emailFormat.ts, kept in settings): "Customize format" opens an editor in the same
// dialog, next to the live result: a preset, which template to edit, and the template as drag-and-drop blocks
// (emailBuilder.tsx) or as template text. Both edit the same template.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  DEFAULT_EMAIL_FORMAT,
  EMAIL_FIELDS,
  EMAIL_PRESETS,
  EMAIL_TEMPLATE_KEYS,
  detectPrintedLines,
  formatEmailReview,
  matchingPreset,
  parseNote,
  printedRangeForQuote,
  type EmailFormat,
  type EmailTemplateKey,
  type LineRange,
  type PageNotes,
  type PrintedLines,
  type QuoteHead,
} from "@pdf-reviewer/core";
import { doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { getActivePdf, getPageLines, type PageLinesEntry } from "../pdf/lineCache";
import { reviewerName, settings, updateSettings } from "../settings/store";
import { openDialog } from "./dialog";
import { copyText } from "./exporting";
import { EmailBuilder, fieldLabel } from "./emailBuilder";
import "./email.css";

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

/** Shown in the preview while the review has no notes, so the format can still be designed. */
const SAMPLE_NOTES: PageNotes = new Map([
  [2, "The figures on this page are hard to read.\n\nline 4\n```\nthe comparator offset is calibrated once\n```\nHow often in practice?\nPlease also give the drift.\n"],
  [5, "line 7\n```\nthe reference voltage is fixed\n```\nWhich value?\n"],
]);
const sampleLines = (page: number): LineRange | null => (page === 2 ? { start: 112, end: 113 } : { start: 230, end: 230 });

function templateLabel(k: EmailTemplateKey): string {
  switch (k) {
    case "quoteItem":
      return t("email.tpl.quoteItem", "Comment");
    case "pageItem":
      return t("email.tpl.pageItem", "Page comment");
    case "lineSingle":
      return t("email.tpl.lineSingle", "One line");
    case "lineRange":
      return t("email.tpl.lineRange", "Line range");
    case "header":
      return t("email.tpl.header", "Greeting");
    case "footer":
      return t("email.tpl.footer", "Closing");
  }
}

function presetLabel(id: string): string {
  switch (id) {
    case "numbered":
      return t("email.preset.numbered", "Numbered (p. 3, l. 12)");
    case "reply":
      return t("email.preset.reply", "Reply style (> quote)");
    case "compact":
      return t("email.preset.compact", "Compact, one line each");
    case "korean":
      return t("email.preset.korean", "Korean (3쪽 12행)");
    default:
      return id;
  }
}

function FormatEditor(props: { format: EmailFormat; onChange: (f: EmailFormat) => void }) {
  const f = props.format;
  const [target, setTarget] = useState<EmailTemplateKey>("quoteItem");
  const [mode, setMode] = useState<"builder" | "text">("builder");
  const preset = matchingPreset(f);
  const set = (k: EmailTemplateKey, v: string) => props.onChange({ ...f, [k]: v });
  // The builder keeps its own blocks while editing; it is remounted (new key) when its template changes from
  // anywhere else (preset, reset, template text), decided here during render so a click cannot race a reset.
  const fromBuilder = useRef<string | null>(null);
  const builderVersion = useRef(0);
  if (f[target] !== fromBuilder.current) {
    builderVersion.current++;
    fromBuilder.current = f[target];
  }

  return (
    <section class="email-format" data-testid="email-format" aria-label={t("email.customize", "Customize format")}>
      <div class="email-format-top">
        <label>
          {t("email.preset", "Preset")}{" "}
          <select
            data-testid="email-preset"
            value={preset ?? "custom"}
            onChange={(e) => {
              const p = EMAIL_PRESETS.find((x) => x.id === (e.currentTarget as HTMLSelectElement).value);
              if (p) props.onChange({ ...p.format, header: f.header, footer: f.footer });
            }}
          >
            {preset === null && <option value="custom">{t("email.preset.custom", "Custom")}</option>}
            {EMAIL_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {presetLabel(p.id)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="email-blank"
            checked={f.blankLineBetween}
            onChange={(e) => props.onChange({ ...f, blankLineBetween: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.blankLine", "Blank line between comments")}
        </label>
        <button type="button" class="btn btn--ghost" data-testid="email-reset" onClick={() => props.onChange(DEFAULT_EMAIL_FORMAT)}>
          {t("email.reset", "Reset")}
        </button>
      </div>

      <div class="email-tabs" role="tablist" aria-label={t("email.part", "Part")}>
        {EMAIL_TEMPLATE_KEYS.map((k) => (
          <button
            type="button"
            role="tab"
            key={k}
            data-testid={`email-tab-${k}`}
            aria-selected={target === k}
            class={`email-tab${target === k ? " is-active" : ""}`}
            onClick={() => setTarget(k)}
          >
            {templateLabel(k)}
          </button>
        ))}
        <span class="email-mode" role="group" aria-label={t("email.editMode", "Edit as")}>
          <button type="button" data-testid="email-mode-builder" aria-pressed={mode === "builder"} class={`email-tab${mode === "builder" ? " is-active" : ""}`} onClick={() => setMode("builder")}>
            {t("email.mode.builder", "Blocks")}
          </button>
          <button type="button" data-testid="email-mode-text" aria-pressed={mode === "text"} class={`email-tab${mode === "text" ? " is-active" : ""}`} onClick={() => setMode("text")}>
            {t("email.mode.text", "Template text")}
          </button>
        </span>
      </div>

      {mode === "builder" ? (
        <EmailBuilder
          key={`${target}:${builderVersion.current}`}
          template={f[target]}
          fields={EMAIL_FIELDS[target]}
          label={templateLabel(target)}
          onChange={(v) => {
            fromBuilder.current = v;
            set(target, v);
          }}
        />
      ) : (
        <div class="email-tpl">
          <textarea
            data-testid="email-template"
            class="email-tpl-text"
            spellcheck={false}
            value={f[target]}
            aria-label={templateLabel(target)}
            onInput={(e) => set(target, (e.currentTarget as HTMLTextAreaElement).value)}
          />
          <p class="dlg-note">
            {t("email.syntax", "Fields: {fields}. [[ … ]] is dropped when a field inside it is empty. {{ and }} write literal braces.", {
              fields: EMAIL_FIELDS[target].map((n) => `{${n}} ${fieldLabel(n)}`).join(", "),
            })}
          </p>
        </div>
      )}
    </section>
  );
}

function EmailView(props: { close: () => void }) {
  const all = notes.value;
  const s = settings.value;
  const [scan, setScan] = useState<PrintedScan | null>(null);
  const [customizing, setCustomizing] = useState(false);
  useEffect(() => {
    let live = true;
    void scanPrinted(all).then((r) => live && setScan(r));
    return () => {
      live = false;
    };
  }, [all]);

  const hasNotes = [...all.values()].some((n) => n.trim() !== "");
  const printedOn = s.emailPrinted && !!scan && scan.found.length > 0;
  const d = doc.value;
  const context = useMemo(() => {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return { file: d?.fileName ?? "", reviewer: reviewerName() ?? "", date };
  }, [d, s.reviewerName]);
  const text = useMemo(
    () =>
      hasNotes
        ? formatEmailReview(all, {
            printedLines: scan?.lookup,
            showPrintedLines: printedOn,
            maxQuoteLength: s.emailShorten ? MAX_QUOTE : 0,
            format: s.emailFormat,
            context,
          })
        : "",
    [all, scan, printedOn, s.emailShorten, s.emailFormat, context, hasNotes],
  );
  const sample = useMemo(
    () =>
      hasNotes
        ? ""
        : formatEmailReview(SAMPLE_NOTES, { printedLines: sampleLines, maxQuoteLength: MAX_QUOTE, format: s.emailFormat, context }),
    [hasNotes, s.emailFormat, context],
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
    <div class={`email-view${customizing ? " is-customizing" : ""}`} data-testid="email-view">
      <p class="dlg-note">
        {t("email.intro", "Plain text to paste into an email to the author: page, printed line numbers when the PDF has them, the quote, then your comment. Copying this does not count as an export.")}
      </p>
      <div class="email-options">
        <label>
          <input
            type="checkbox"
            data-testid="email-printed"
            checked={s.emailPrinted}
            disabled={!scan || scan.found.length === 0}
            onChange={(e) => updateSettings({ emailPrinted: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.usePrinted", "Use the PDF's printed line numbers")}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="email-shorten"
            checked={s.emailShorten}
            onChange={(e) => updateSettings({ emailShorten: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.shorten", "Shorten long quotes")}
        </label>
        <button
          type="button"
          class="btn btn--ghost email-customize"
          data-testid="email-customize"
          aria-expanded={customizing}
          onClick={() => setCustomizing(!customizing)}
        >
          {customizing ? t("email.customizeDone", "Hide format editor") : t("email.customize", "Customize format")}
        </button>
      </div>
      <p class="dlg-note email-status" data-testid="email-status" aria-live="polite">
        {status}
      </p>
      <div class="email-body">
        {customizing && <FormatEditor format={s.emailFormat} onChange={(f) => updateSettings({ emailFormat: f })} />}
        <div class="email-result">
          {!hasNotes && <p class="dlg-note">{t("email.sample", "No notes yet. This example shows your format:")}</p>}
          <textarea
            class="email-text"
            data-testid="email-text"
            readOnly
            value={hasNotes ? text : sample}
            aria-label={t("email.title", "Email version")}
          />
        </div>
      </div>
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
