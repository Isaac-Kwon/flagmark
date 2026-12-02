// Email version (File ▸ Email version…, a button in the Full view dialog, and the Email mode of the full view pane):
// the whole review as plain text for an email to the author (core/email.ts). Locations use the line numbers the user
// picks: those PRINTED in the PDF when it was typeset with LaTeX `lineno` (detected per page), PDF Reviewer's own
// (the `line N` of each quote), or none (the quote alone). The comments can be grouped by page under a page heading. Copying it is not an export: the review
// file's history and "unexported changes" state are untouched.
//
// The format is the user's (core/emailFormat.ts, kept in settings): "Customize format" opens an editor in the same
// dialog, next to the live result: a preset, the part to edit (a comment has one template per case: quote with /
// without printed line numbers, marked area, page comment), and the template as drag-and-drop blocks
// (emailBuilder.tsx) or as template text, which edit the same template. The format exports to / imports from JSON.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  DEFAULT_EMAIL_FORMAT,
  EMAIL_CASES,
  EMAIL_FIELDS,
  EMAIL_MARKERS,
  EMAIL_PRESETS,
  detectPrintedLines,
  emailCaseCounts,
  emailFormatFromJson,
  emailFormatToJson,
  hasLeadingNumbers,
  removeLeadingNumbers,
  renderEmail,
  matchingPreset,
  parseNote,
  printedRangeForQuote,
  type EmailBlock,
  type EmailBlockKind,
  type EmailLineNumbers,
  type EmailCase,
  type EmailMarker,
  type RenderedEmail,
  type EmailFormat,
  type EmailTemplateKey,
  type LineRange,
  type PageNotes,
  type PrintedLines,
  type QuoteHead,
} from "@pdf-reviewer/core";
import { doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { logEvent } from "../debug/log";
import { getActivePdf, getPageLines, type PageLinesEntry } from "../pdf/lineCache";
import { reviewerName, settings, updateSettings } from "../settings/store";
import { pickFile } from "../menu/pickFile";
import { IconButton } from "../app/IconButton";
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

/** Shown in the preview while the review has no notes, so the format can still be designed: one comment per case. */
const SAMPLE_NOTES: PageNotes = new Map([
  [2, "The figures on this page are hard to read.\n\nline 4\n```\nthe comparator offset is calibrated once\n```\nHow often in practice?\nPlease also give the drift.\n"],
  [5, "line 7\n```\nthe reference voltage is fixed\n```\nWhich value?\n\narea 70,5,95,20\n```\n```\nWhat is this mark?\n"],
]);
const sampleLines = (page: number): LineRange | null => (page === 2 ? { start: 112, end: 113 } : null);

/** A part of the format; Comment and Line numbers have one template per case / kind. */
type Part = "comment" | "lines" | "page" | "header" | "footer";
const PART_KEYS: Record<Part, readonly EmailTemplateKey[]> = {
  comment: EMAIL_CASES,
  lines: ["lineSingle", "lineRange"],
  page: ["pageHeading"],
  header: ["header"],
  footer: ["footer"],
};

function partLabel(p: Part): string {
  switch (p) {
    case "comment":
      return t("email.tpl.comment", "Comment");
    case "lines":
      return t("email.tpl.lines", "Line numbers");
    case "page":
      return t("email.tpl.pageHeading", "Page heading");
    case "header":
      return t("email.tpl.header", "Greeting");
    case "footer":
      return t("email.tpl.footer", "Closing");
  }
}

/** Label of a case / line kind (the sub-tabs). */
function keyLabel(k: EmailTemplateKey): string {
  switch (k) {
    case "quoteLines":
      return t("email.case.quoteLines", "Quote + line numbers");
    case "quoteNoLines":
      return t("email.case.quoteNoLines", "Quote, no line numbers");
    case "areaItem":
      return t("email.case.areaItem", "No quote: marked area");
    case "pageItem":
      return t("email.case.pageItem", "No quote: page comment");
    case "lineSingle":
      return t("email.tpl.lineSingle", "One line");
    case "lineRange":
      return t("email.tpl.lineRange", "Line range");
    case "pageHeading":
      return t("email.tpl.pageHeading", "Page heading");
    case "header":
      return t("email.tpl.header", "Greeting");
    case "footer":
      return t("email.tpl.footer", "Closing");
  }
}

/** When a case's template is used (shown under the case tabs). */
function caseHint(k: EmailCase): string {
  switch (k) {
    case "quoteLines":
      return t("email.caseHint.quoteLines", "A quote with line numbers: printed in the PDF or PDF Reviewer's, as chosen under Line numbers.");
    case "quoteNoLines":
      return t("email.caseHint.quoteNoLines", "A quote without line numbers (none found, or Line numbers set to None).");
    case "areaItem":
      return t("email.caseHint.areaItem", "A marked area of the page without text: no quote, no line numbers.");
    case "pageItem":
      return t("email.caseHint.pageItem", "Text written for the page before its first quote: no quote, no line numbers.");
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

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Paste or pick a format JSON file (emailFormatFromJson). */
function JsonImport(props: { onImport: (f: EmailFormat) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const apply = (s: string) => {
    try {
      props.onImport(emailFormatFromJson(s));
    } catch (err) {
      setError(t("email.jsonError", "Could not read this format: {msg}", { msg: err instanceof Error ? err.message : String(err) }));
    }
  };
  return (
    <div class="email-json" data-testid="email-json-import">
      <textarea
        class="email-tpl-text"
        data-testid="email-json-text"
        spellcheck={false}
        placeholder={t("email.jsonPaste", "Paste a format JSON here")}
        value={text}
        onInput={(e) => {
          setText((e.currentTarget as HTMLTextAreaElement).value);
          setError(null);
        }}
      />
      {error && (
        <p class="email-json-error" role="alert">
          {error}
        </p>
      )}
      <div class="email-json-actions">
        <button
          type="button"
          class="btn btn--ghost"
          onClick={() =>
            pickFile(".json,application/json").then(async (f) => {
              if (f) apply(await f.text());
            })
          }
        >
          {t("email.jsonFile", "Choose a file…")}
        </button>
        <span class="email-json-spacer" />
        <button type="button" class="btn btn--ghost" onClick={props.onCancel}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="email-json-apply" disabled={!text.trim()} onClick={() => apply(text)}>
          {t("email.jsonApply", "Use this format")}
        </button>
      </div>
    </div>
  );
}

/** A request to show one template in the editor (clicking a part of the result). `seq` makes repeats count. */
interface EditorFocus {
  key: EmailTemplateKey;
  seq: number;
}

function partOf(k: EmailTemplateKey): Part {
  return (Object.keys(PART_KEYS) as Part[]).find((p) => PART_KEYS[p].includes(k)) ?? "comment";
}

/**
 * The whole format as JSON (emailFormatToJson), editable in place. Every edit that parses (emailFormatFromJson) is
 * applied at once; while the text does not parse, the reason is shown and nothing changes. While the field has focus
 * the text is left as typed; otherwise it follows the format (edits in the other modes, presets, import).
 */
function JsonEditor(props: { format: EmailFormat; onChange: (f: EmailFormat) => void }) {
  const json = emailFormatToJson(props.format);
  const [draft, setDraft] = useState(json);
  const [error, setError] = useState<string | null>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) {
      setDraft(json);
      setError(null);
    }
  }, [json]);
  const edit = (v: string) => {
    setDraft(v);
    try {
      const f = emailFormatFromJson(v);
      setError(null);
      if (emailFormatToJson(f) !== json) props.onChange(f);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div class="email-jsonedit">
      <textarea
        class="email-tpl-text email-jsonedit-text"
        data-testid="email-json-edit"
        spellcheck={false}
        value={draft}
        aria-label={t("email.mode.jsonHint", "The whole format as JSON, editable")}
        aria-invalid={error !== null}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          if (error === null) setDraft(json); // tidy up (canonical formatting)
        }}
        onInput={(e) => edit((e.currentTarget as HTMLTextAreaElement).value)}
      />
      <p class={`dlg-note email-jsonedit-status${error ? " is-error" : ""}`} data-testid="email-json-status" aria-live="polite">
        {error
          ? t("email.jsonInvalid", "Not applied: {msg}", { msg: error })
          : t("email.jsonValid", "Edits apply as you type. Templates use the same syntax as the template text.")}
      </p>
    </div>
  );
}

function FormatEditor(props: {
  format: EmailFormat;
  onChange: (f: EmailFormat) => void;
  counts: Record<EmailCase, number>;
  focus: EditorFocus | null;
}) {
  const f = props.format;
  const [part, setPart] = useState<Part>("comment");
  const [keyOf, setKeyOf] = useState<Record<Part, EmailTemplateKey>>({ comment: "quoteLines", lines: "lineSingle", page: "pageHeading", header: "header", footer: "footer" });
  const [mode, setMode] = useState<"builder" | "text" | "json">("builder");
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (!props.focus) return;
    const p = partOf(props.focus.key);
    setPart(p);
    setMode((m) => (m === "json" ? "builder" : m)); // a clicked part is shown as its template
    setKeyOf((cur) => ({ ...cur, [p]: props.focus!.key }));
  }, [props.focus?.seq]);
  const target = keyOf[part];
  const preset = matchingPreset(f);
  const set = (k: EmailTemplateKey, v: string) => props.onChange({ ...f, [k]: v });
  // The builder keeps its own blocks while editing; it is remounted (new key) when its template changes from
  // anywhere else (preset, reset, template text, copy, import), decided here during render so a click cannot race.
  const fromBuilder = useRef<string | null>(null);
  const builderVersion = useRef(0);
  if (f[target] !== fromBuilder.current) {
    builderVersion.current++;
    fromBuilder.current = f[target];
  }
  const fileName = "email-format.json";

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
          {t("email.marker", "List marker")}{" "}
          <select
            data-testid="email-marker"
            value={f.marker}
            onChange={(e) => props.onChange({ ...f, marker: (e.currentTarget as HTMLSelectElement).value as EmailMarker })}
          >
            {EMAIL_MARKERS.map((m) => (
              <option key={m} value={m}>
                {markerLabel(m)}
              </option>
            ))}
          </select>
        </label>
        {hasLeadingNumbers(f) && (
          <button
            type="button"
            class="btn btn--ghost"
            data-testid="email-remove-numbers"
            title={t("email.removeNumbersHint", "Your templates write the number ({n}) themselves. Remove it from the start of every comment template, and use the list marker instead.")}
            onClick={() => props.onChange(removeLeadingNumbers(f))}
          >
            {t("email.removeNumbers", "Remove numbers from all templates")}
          </button>
        )}
        <label>
          <input
            type="checkbox"
            data-testid="email-blank"
            checked={f.blankLineBetween}
            onChange={(e) => props.onChange({ ...f, blankLineBetween: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.blankLine", "Blank line between comments")}
        </label>
        <span class="email-format-json" role="group" aria-label="JSON">
          <button
            type="button"
            class="btn btn--ghost"
            data-testid="email-json-export"
            title={t("email.jsonExportHint", "Save the format as a JSON file")}
            onClick={() => download(fileName, emailFormatToJson(f))}
          >
            {t("email.jsonExport", "Export JSON")}
          </button>
          <button
            type="button"
            class="btn btn--ghost"
            data-testid="email-json-copy"
            onClick={() =>
              void copyText(emailFormatToJson(f)).then((ok) =>
                showStatus(ok ? t("email.jsonCopied", "Copied the format as JSON.") : t("export.copyFailed", "Could not copy to the clipboard."), ok ? "info" : "error"),
              )
            }
          >
            {t("email.jsonCopy", "Copy JSON")}
          </button>
          <button type="button" class="btn btn--ghost" data-testid="email-json-open" aria-expanded={importing} onClick={() => setImporting(!importing)}>
            {t("email.jsonImport", "Import JSON…")}
          </button>
          <button type="button" class="btn btn--ghost" data-testid="email-reset" onClick={() => props.onChange(DEFAULT_EMAIL_FORMAT)}>
            {t("email.reset", "Reset")}
          </button>
        </span>
      </div>
      {importing && (
        <JsonImport
          onCancel={() => setImporting(false)}
          onImport={(nf) => {
            props.onChange(nf);
            setImporting(false);
            showStatus(t("email.jsonImported", "Format imported."));
          }}
        />
      )}

      <div class="email-tabs" role="tablist" aria-label={t("email.part", "Part")}>
        {mode !== "json" && (Object.keys(PART_KEYS) as Part[]).map((p) => (
          <button
            type="button"
            role="tab"
            key={p}
            data-testid={`email-part-${p}`}
            aria-selected={part === p}
            class={`email-tab${part === p ? " is-active" : ""}`}
            onClick={() => setPart(p)}
          >
            {partLabel(p)}
          </button>
        ))}
        <span class="email-mode" role="group" aria-label={t("email.editMode", "Edit as")}>
          <button type="button" data-testid="email-mode-builder" aria-pressed={mode === "builder"} class={`email-tab${mode === "builder" ? " is-active" : ""}`} onClick={() => setMode("builder")}>
            {t("email.mode.builder", "Blocks")}
          </button>
          <button type="button" data-testid="email-mode-text" aria-pressed={mode === "text"} class={`email-tab${mode === "text" ? " is-active" : ""}`} onClick={() => setMode("text")}>
            {t("email.mode.text", "Template text")}
          </button>
          <button
            type="button"
            data-testid="email-mode-json"
            aria-pressed={mode === "json"}
            class={`email-tab${mode === "json" ? " is-active" : ""}`}
            title={t("email.mode.jsonHint", "The whole format as JSON, editable")}
            onClick={() => setMode("json")}
          >
            JSON
          </button>
        </span>
      </div>

      {mode === "json" ? (
        <JsonEditor format={f} onChange={props.onChange} />
      ) : (
        <>
      {PART_KEYS[part].length > 1 && (
        <div class={`email-cases${part === "comment" ? " email-cases--grid" : ""}`} role="tablist" aria-label={partLabel(part)}>
          {PART_KEYS[part].map((k) => {
            const n = part === "comment" ? props.counts[k as EmailCase] : null;
            return (
              <button
                type="button"
                role="tab"
                key={k}
                data-testid={`email-case-${k}`}
                aria-selected={target === k}
                class={`email-case${target === k ? " is-active" : ""}`}
                onClick={() => setKeyOf({ ...keyOf, [part]: k })}
              >
                <span>{keyLabel(k)}</span>
                {n !== null && (
                  <span class={`email-case-count${n ? "" : " is-zero"}`} title={t("email.caseCount", "{n} comments in this review", { n })}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {part === "comment" && settings.value.emailGroupByPage && (
        <p class="dlg-note" data-testid="email-grouped-hint">
          {t("email.groupedHint", "Grouped by page: {page} is empty in these templates (the page heading shows it). Put it inside [[ ]] so the text around it drops out too.")}
        </p>
      )}
      {part === "page" && (
        <p class="dlg-note">{t("email.pageHeadingHint", "Used when the email is grouped by page: one heading before each page's comments.")}</p>
      )}
      {part === "comment" && (
        <div class="email-case-info">
          <span class="dlg-note">{caseHint(target as EmailCase)}</span>
          <select
            class="email-copy-from"
            data-testid="email-copy-from"
            value=""
            aria-label={t("email.copyFrom", "Copy from another case")}
            onChange={(e) => {
              const from = (e.currentTarget as HTMLSelectElement).value as EmailCase;
              if (from) set(target, f[from]);
            }}
          >
            <option value="">{t("email.copyFrom", "Copy from another case")}</option>
            {EMAIL_CASES.filter((c) => c !== target).map((c) => (
              <option key={c} value={c}>
                {keyLabel(c)}
              </option>
            ))}
          </select>
        </div>
      )}

      {mode === "builder" ? (
        <EmailBuilder
          key={`${target}:${builderVersion.current}`}
          template={f[target]}
          fields={EMAIL_FIELDS[target]}
          label={keyLabel(target)}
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
            aria-label={keyLabel(target)}
            onInput={(e) => set(target, (e.currentTarget as HTMLTextAreaElement).value)}
          />
          <p class="dlg-note">
            {t("email.syntax", "Fields: {fields}. [[ … ]] is dropped when a field inside it is empty. {{ and }} write literal braces.", {
              fields: EMAIL_FIELDS[target].map((n) => `{${n}} ${fieldLabel(n)}`).join(", "),
            })}
          </p>
        </div>
      )}
        </>
      )}
    </section>
  );
}

function markerLabel(m: EmailMarker): string {
  switch (m) {
    case "number":
      return t("email.marker.number", "1. 2. 3.");
    case "paren":
      return t("email.marker.paren", "1) 2) 3)");
    case "dash":
      return t("email.marker.dash", "- (dash)");
    case "bullet":
      return t("email.marker.bullet", "• (bullet)");
    case "none":
      return t("email.marker.none", "None");
  }
}

/** Label of the part that produced a block. */
function blockLabel(b: EmailBlock): string {
  if (b.kind === "overall") return t("overall.title", "Overall comment");
  if (b.kind === "header" || b.kind === "footer" || b.kind === "pageHeading") return keyLabel(b.kind);
  return `${t("email.tpl.comment", "Comment")} · ${keyLabel(b.kind)}`;
}

/** Label of a field span inside a block ({lines} says which line template made it). */
function spanLabel(field: string, b: EmailBlock): string {
  if (field === "marker") return t("email.marker", "List marker");
  if (field === "lines" && b.lineKind) return `${t("email.tpl.lines", "Line numbers")} · ${keyLabel(b.lineKind)}`;
  return fieldLabel(field);
}

const PART_KINDS: readonly EmailBlockKind[] = ["header", "overall", "pageHeading", ...EMAIL_CASES, "footer"];

/**
 * The result as tagged parts: each block (greeting, a comment of some case, closing) in its own colour with its
 * name, line numbers marked as one line / range, other fields underlined (name on hover). Clicking a block (or
 * its line numbers) opens that template in the format editor. The text is the same as the copied text.
 */
function EmailParts(props: { rendered: RenderedEmail; onPick: (k: EmailTemplateKey) => void }) {
  const { blocks } = props.rendered;
  const present = new Set<string>(blocks.map((b) => b.kind));
  const lineKinds = new Set(blocks.map((b) => b.lineKind).filter(Boolean) as string[]);
  return (
    <div class="email-parts" data-testid="email-parts">
      <div class="ep-legend" aria-label={t("email.legend", "Parts")}>
        {PART_KINDS.filter((k) => present.has(k)).map((k) => (
          <span key={k} class={`ep-key ep-k-${k}`}>
            {k === "overall" ? t("overall.title", "Overall comment") : keyLabel(k)}
          </span>
        ))}
        {[...lineKinds].map((k) => (
          <span key={k} class={`ep-key ep-k-${k}`}>
            {keyLabel(k as EmailTemplateKey)}
          </span>
        ))}
      </div>
      <div class="ep-doc">
        {blocks.map((b, i) => {
          const gap = b.gapBefore;
          // The overall comment is the note itself, not made by a template: nothing to open.
          const kind = b.kind === "overall" ? null : b.kind;
          return (
            <div
              key={i}
              class={`ep-block ep-k-${b.kind}${gap ? " has-gap" : ""}`}
              data-kind={b.kind}
              role={kind ? "button" : undefined}
              tabIndex={kind ? 0 : undefined}
              title={kind ? t("email.partEdit", "{part}: click to edit this template", { part: blockLabel(b) }) : blockLabel(b)}
              onClick={kind ? () => props.onPick(kind) : undefined}
              onKeyDown={kind ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), props.onPick(kind)) : undefined}
            >
              <span class="ep-tag" data-testid="ep-tag">
                {blockLabel(b)}
                {b.lineKind ? ` · ${keyLabel(b.lineKind)}` : ""}
              </span>
              {b.lines.map((line, li) => (
                <div key={li} class="ep-line">
                  {line.length === 0 ? "​" : null}
                  {line.map((sp, si) =>
                    sp.field ? (
                      <span
                        key={si}
                        class={`ep-field ep-f-${sp.field}${sp.field === "lines" && b.lineKind ? ` ep-k-${b.lineKind}` : ""}`}
                        data-field={sp.field}
                        data-line-kind={sp.field === "lines" ? b.lineKind : undefined}
                        title={spanLabel(sp.field, b)}
                        onClick={
                          sp.field === "lines" && b.lineKind
                            ? (e) => {
                                e.stopPropagation();
                                props.onPick(b.lineKind!);
                              }
                            : undefined
                        }
                      >
                        {sp.text}
                      </span>
                    ) : (
                      <span key={si}>{sp.text}</span>
                    ),
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The email for the current notes (or the sample when there are none), shared by the dialog and the full view:
 * `text` is what Copy copies (empty without notes), `shown` the rendered email on screen (text + tagged blocks).
 */
function useEmailOutput() {
  const all = notes.value;
  const s = settings.value;
  const [scan, setScan] = useState<PrintedScan | null>(null);
  useEffect(() => {
    let live = true;
    void scanPrinted(all).then((r) => live && setScan(r));
    return () => {
      live = false;
    };
  }, [all]);

  const hasNotes = [...all.values()].some((n) => n.trim() !== "");
  const lineNumbers = s.emailLines;
  const groupByPage = s.emailGroupByPage;
  const d = doc.value;
  const context = useMemo(() => {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return { file: d?.fileName ?? "", reviewer: reviewerName() ?? "", date };
  }, [d, s.reviewerName]);
  const rendered = useMemo(
    () =>
      hasNotes
        ? renderEmail(all, {
            printedLines: scan?.lookup,
            lineNumbers,
            groupByPage,
            maxQuoteLength: s.emailShorten ? MAX_QUOTE : 0,
            format: s.emailFormat,
            context,
          })
        : null,
    [all, scan, lineNumbers, groupByPage, s.emailShorten, s.emailFormat, context, hasNotes],
  );
  const text = rendered?.text ?? "";
  const counts = useMemo(
    () =>
      hasNotes
        ? emailCaseCounts(all, { printedLines: scan?.lookup, lineNumbers, format: s.emailFormat })
        : emailCaseCounts(SAMPLE_NOTES, { printedLines: sampleLines, lineNumbers }),
    [all, scan, lineNumbers, s.emailFormat, hasNotes],
  );
  const sample = useMemo(
    () =>
      hasNotes
        ? null
        : renderEmail(SAMPLE_NOTES, { printedLines: sampleLines, lineNumbers, groupByPage, maxQuoteLength: MAX_QUOTE, format: s.emailFormat, context }),
    [hasNotes, lineNumbers, groupByPage, s.emailFormat, context],
  );
  const shown = rendered ?? sample;

  let status: string;
  if (lineNumbers === "app")
    status = t("email.appLines", "Line numbers as PDF Reviewer counts them on each page (the \"line\" of each quote).");
  else if (lineNumbers === "none") status = t("email.noLines", "No line numbers: comments are located by page and quote.");
  else if (lineNumbers === "auto" && scan && !scan.pdfAvailable)
    status = t("email.autoNoPdf", "Printed line numbers need the PDF in this window: using PDF Reviewer's.");
  else if (lineNumbers === "auto" && scan && scan.found.length === 0)
    status = t("email.autoNone", "No printed line numbers (LaTeX lineno) found: using PDF Reviewer's.");
  else if (lineNumbers === "auto" && scan && scan.found.length < scan.scanned.length)
    status = t("email.autoFound", "Printed line numbers found on {n} of {m} pages with quotes; PDF Reviewer's on the others.", {
      n: scan.found.length,
      m: scan.scanned.length,
    });
  else if (!scan) status = t("email.scanning", "Looking for printed line numbers…");
  else if (!scan.pdfAvailable) status = t("email.noPdf", "Printed line numbers need the PDF in this window. Comments are located by page and quote.");
  else if (scan.found.length === 0)
    status = t("email.noLineno", "No printed line numbers (LaTeX lineno) found. Comments are located by page and quote.");
  else
    status = t("email.found", "Printed line numbers found on {n} of {m} pages with quotes.", {
      n: scan.found.length,
      m: scan.scanned.length,
    });

  /** Copy the email text; returns whether it was copied. */
  const copy = async (): Promise<boolean> => {
    if (!text) return false;
    if (await copyText(text)) {
      logEvent("info", "app", `export copy (email, ${notes.peek().size} pages with notes, ${new TextEncoder().encode(text).length} bytes)`);
      showStatus(t("email.copied", "Copied the email version."));
      return true;
    }
    showStatus(t("export.copyFailed", "Could not copy to the clipboard."), "error");
    return false;
  };

  return { text, shown, hasNotes, scan, status, counts, copy };
}

function EmailView(props: { close: () => void }) {
  const s = settings.value;
  const [customizing, setCustomizing] = useState(false);
  const { text, shown, hasNotes, status, counts, copy: copyOut } = useEmailOutput();
  const [focus, setFocus] = useState<EditorFocus | null>(null);
  const editPart = (key: EmailTemplateKey) => {
    setCustomizing(true);
    setFocus((f) => ({ key, seq: (f?.seq ?? 0) + 1 }));
  };

  const copy = async () => {
    if (await copyOut()) props.close();
  };

  return (
    <div class={`email-view${customizing ? " is-customizing" : ""}`} data-testid="email-view">
      <p class="dlg-note">
        {t("email.intro", "Plain text to paste into an email to the author: page, line numbers, the quote, then your comment. Copying this does not count as an export.")}
      </p>
      <div class="email-options">
        <LineNumbersSelect testId="email-lines" />
        <GroupByPageCheck testId="email-group" />
        <label>
          <input
            type="checkbox"
            data-testid="email-shorten"
            checked={s.emailShorten}
            onChange={(e) => updateSettings({ emailShorten: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.shorten", "Shorten long quotes")}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="email-show-parts"
            checked={s.emailShowParts}
            onChange={(e) => updateSettings({ emailShowParts: (e.currentTarget as HTMLInputElement).checked })}
          />{" "}
          {t("email.showParts", "Show how each part was recognized")}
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
        {customizing && <FormatEditor format={s.emailFormat} counts={counts} focus={focus} onChange={(f) => updateSettings({ emailFormat: f })} />}
        <div class="email-result">
          {!hasNotes && <p class="dlg-note">{t("email.sample", "No notes yet. This example shows your format:")}</p>}
          {s.emailShowParts && shown && <EmailParts rendered={shown} onPick={editPart} />}
          <textarea
            class="email-text"
            data-testid="email-text"
            readOnly
            hidden={s.emailShowParts}
            value={shown?.text ?? ""}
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

/** Which line numbers the locations use (setting emailLines). */
function LineNumbersSelect(props: { testId: string }) {
  const v = settings.value.emailLines;
  return (
    <label class="email-lines">
      {t("email.lines", "Line numbers")}{" "}
      <select
        data-testid={props.testId}
        value={v}
        onChange={(e) => updateSettings({ emailLines: (e.currentTarget as HTMLSelectElement).value as EmailLineNumbers })}
      >
        <option value="auto">{t("email.lines.auto", "Auto (printed in the PDF, else PDF Reviewer's)")}</option>
        <option value="printed">{t("email.lines.printed", "Printed in the PDF (LaTeX lineno)")}</option>
        <option value="app">{t("email.lines.app", "PDF Reviewer's")}</option>
        <option value="none">{t("email.lines.none", "None")}</option>
      </select>
    </label>
  );
}

/** Group the comments by page under a page heading (setting emailGroupByPage). */
function GroupByPageCheck(props: { testId: string }) {
  return (
    <label>
      <input
        type="checkbox"
        data-testid={props.testId}
        checked={settings.value.emailGroupByPage}
        onChange={(e) => updateSettings({ emailGroupByPage: (e.currentTarget as HTMLInputElement).checked })}
      />{" "}
      {t("email.groupByPage", "Group by page")}
    </label>
  );
}

export function openEmailView(): void {
  void openDialog<void>(t("email.title", "Email version"), (close) => <EmailView close={() => close(null)} />, { wide: true });
}

/**
 * The email version as a mode of the full view (split pane / full-view window): the same text as the dialog, read-only,
 * with Copy and a way into the format editor (the dialog). Options and format are the shared settings.
 */
export function EmailPane() {
  const { text, shown, hasNotes, status, copy } = useEmailOutput();
  return (
    <div class="fv-email" data-testid="fullview-email">
      <div class="fv-email-bar">
        <LineNumbersSelect testId="fullview-email-lines" />
        <GroupByPageCheck testId="fullview-email-group" />
        <span class="tb-spacer" />
        <button type="button" class="btn btn--ghost" data-testid="fullview-email-format" onClick={openEmailView}>
          {t("fullView.emailFormat", "Format…")}
        </button>
        <IconButton
          icon="copy"
          variant="plain"
          data-testid="fullview-email-copy"
          label={t("notes.copy", "Copy")}
          text={t("notes.copy", "Copy")}
          disabled={!text}
          onClick={() => void copy()}
        />
      </div>
      <div class="fv-email-statusbar">
        <span class="fv-email-status" data-testid="fullview-email-status" aria-live="polite" title={status}>
          {hasNotes ? status : t("email.sample", "No notes yet. This example shows your format:")}
        </span>
      </div>
      <pre class="fv-text fv-email-text" tabIndex={0} aria-label={t("email.title", "Email version")}>
        {shown?.text ?? ""}
      </pre>
    </div>
  );
}
