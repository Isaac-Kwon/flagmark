// Translate as a background job (docs/LLM.md A.4): quoted PDF text (a PDF selection or the quote of the comment
// under the notes cursor), or Markdown from the notes (the selection or the comment text). The window picks what
// to translate and the source / target languages (remembered separately for quotes and notes: reading a paper and
// writing comments usually go in opposite directions). A note translation replaces its text when applied (one
// undoable edit); a quote translation is added to the note like an Ask answer.
import { useEffect, useState } from "preact/hooks";
import { currentPage, notes, showStatus } from "../../app/state";
import { lang, t } from "../../app/i18n";
import { openDialog } from "../../notes/dialog";
import { getEditor, goToPage } from "../../notes/controller";
import { chat } from "../client";
import { appendToNote, contextAround, insertInNote, replaceInNote } from "../docText";
import { suggestionBlock } from "../draft";
import type { QuoteTarget } from "../entry";
import { answerInsertion } from "../inline/model";
import { enqueue, registerJobKind, type JobKindDef } from "../jobs";
import type { AiProvider } from "../config";
import { AUTO_LANGUAGE, TRANSLATE_LANGUAGES, translateLanguage, type TranslateLanguage } from "../languages";
import { translateTargets } from "../store";
import { cleanPlainAnswer, commentAt, quoteBlockAt, relocateRange, translatePrompt } from "../tasks";
import { ProviderSelect, SentPreview, chooseProvider, useProviderChoice } from "../ui";
import { excerpt } from "./polish";
import "./kinds.css";

/** "note": Markdown from the notes (replaced in place) · "quote": quoted PDF text (the translation is added). */
export type TranslateWhat = "note" | "quote";

export interface TranslateData {
  page: number;
  what: TranslateWhat;
  /** Notes-cursor offset when asked; null for a PDF selection. */
  cursor: number | null;
  /** note: the range of `text` in the note when asked (replaceInNote finds it again). quote: unused (0). */
  from: number;
  to: number;
  /** The text sent for translation. */
  text: string;
  /** The quote of the comment (shown for context; for "quote" it is `text`). */
  quote: string | null;
  lines: { start: number; end: number } | null;
  /** Source language code or "auto"; target language code. */
  fromLang: string;
  toLang: string;
  result: string | null;
  applied: boolean;
  /** Rejected in the editor or put away from the result strip (the job stays in the panel). */
  rejected?: boolean;
}

interface Choice {
  what: TranslateWhat;
  label: string;
  from: number;
  to: number;
  text: string;
}

interface Target {
  page: number;
  cursor: number | null;
  quote: string | null;
  lines: { start: number; end: number } | null;
  choices: Choice[];
}

// ---------------------------------------------------------------------------
// Remembered languages

const STORE_KEY = "pdf-reviewer:ai-translate";
type Pair = { from: string; to: string };

function defaultPair(what: TranslateWhat): Pair {
  // The first preset target language (AI settings) when there is one.
  const preset = translateTargets.peek()[0];
  if (preset) return { from: AUTO_LANGUAGE, to: preset };
  const ui = translateLanguage(lang.peek()) ? lang.peek() : "en";
  // Quotes: read the document in the interface language. Notes: comments usually go to the author in English.
  return what === "quote" ? { from: AUTO_LANGUAGE, to: ui } : { from: AUTO_LANGUAGE, to: "en" };
}

function validPair(v: unknown): v is Pair {
  if (!v || typeof v !== "object") return false;
  const p = v as Record<string, unknown>;
  return typeof p.from === "string" && typeof p.to === "string" && (p.from === AUTO_LANGUAGE || !!translateLanguage(p.from)) && !!translateLanguage(p.to);
}

function loadPair(what: TranslateWhat): Pair {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, unknown>;
    if (validPair(all[what])) return all[what];
  } catch {
    /* no storage or bad JSON */
  }
  return defaultPair(what);
}

function savePair(what: TranslateWhat, pair: Pair): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...(all && typeof all === "object" ? all : {}), [what]: pair }));
  } catch {
    /* no storage */
  }
}

// ---------------------------------------------------------------------------
// The job

async function promptFor(d: Pick<TranslateData, "page" | "what" | "text" | "lines" | "fromLang" | "toLang">) {
  // Quotes get a few lines around them for terminology; the reviewer's own Markdown goes alone.
  const context = d.what === "quote" && d.lines ? await contextAround(d.page, d.lines, 6) : null;
  return translatePrompt({ text: d.text, what: d.what, from: d.fromLang, to: d.toLang, context });
}

/** The model's answer without wrappers; text that itself starts with a fence or quote mark is only trimmed. */
function cleanTranslation(source: string, answer: string): string {
  return /^(`{3,}|~{3,}|"|“|<)/.test(source.trim()) ? answer.trim() : cleanPlainAnswer(answer);
}

/** Note text keeps the blank lines / spaces that were around the translated text. */
function keepSpacing(source: string, out: string): string {
  if (!out) return out;
  const lead = /^\s*/.exec(source)?.[0] ?? "";
  const trail = /\s*$/.exec(source)?.[0] ?? "";
  return lead + out + trail;
}

function insertTranslation(d: TranslateData, text: string): boolean {
  if (d.what === "note") return replaceInNote(d.page, d.from, d.to, d.text, text);
  if (d.cursor === null) {
    const block = d.lines ? suggestionBlock({ lines: d.lines, quote: d.text }, text) : text.trim();
    return appendToNote(d.page, block);
  }
  const ed = getEditor();
  const note = ed && currentPage.peek().page === d.page ? ed.getValue() : (notes.peek().get(d.page) ?? "");
  const at = commentAt(note, Math.min(d.cursor, note.length)).bodyTo;
  return insertInNote(d.page, at, answerInsertion(note, at, text));
}

const def: JobKindDef<TranslateData> = {
  kind: "translate",
  async run(ctl) {
    const d = ctl.data();
    const prompt = await promptFor(d);
    ctl.setSent(`${prompt.system}\n\n---\n\n${prompt.user}`);
    const r = await chat({
      provider: ctl.provider,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      effort: "low",
      signal: ctl.signal,
      onText: (text) => ctl.setText(cleanTranslation(d.text, text)),
      onThinking: ctl.setThinking,
    });
    ctl.addUsage(r.usage ? { model: r.model, ...r.usage } : null);
    const out = cleanTranslation(d.text, r.text);
    ctl.setText(out);
    ctl.patchData((x) => ({ ...x, result: x.what === "note" ? keepSpacing(x.text, out) : out }));
  },
  reset: (d) => ({ ...d, result: null, applied: false, rejected: false }),
  async act(ctx, name, args) {
    const d = ctx.job.data;
    if (name === "reveal") {
      await goToPage(d.page);
      const ed = getEditor();
      if (!ed) return;
      const at = d.what === "note" ? relocateRange(ed.getValue(), d.from, d.text) : d.cursor;
      if (at !== null) ed.focusAt(Math.min(at, ed.getValue().length));
      return;
    }
    if (name === "reject") {
      ctx.patchData((x) => ({ ...x, rejected: true }));
      ctx.markSeen();
      return;
    }
    if (name !== "apply") return;
    const text = String((args as { text?: string } | undefined)?.text ?? d.result ?? "");
    if (!text.trim()) return;
    if (!insertTranslation(d, text)) {
      ctx.setNote({
        kind: "error",
        text:
          d.what === "note"
            ? t("ai.polish.changed", "The note changed while the AI was working; nothing was replaced.")
            : t("ai.insertFailed", "Could not add it to the note."),
      });
      return;
    }
    ctx.patchData((x) => ({ ...x, applied: true }));
    ctx.markSeen();
    ctx.setNote({
      kind: "info",
      text: d.what === "note" ? t("ai.tr.replaced", "Text replaced with the translation.") : t("ai.ask.inserted", "Added to the note on page {page}.", { page: d.page }),
    });
  },
};
registerJobKind(def);

// ---------------------------------------------------------------------------
// The window

/** Which choices the window offers: both (AI menu), or only what the quick menu was opened on. */
export type TranslateScope = "any" | "note" | "quote";

/**
 * What can be translated: a PDF selection, or from the notes the Markdown (selection / comment text) and the
 * quote. What the user pointed at comes first: a selection or caret inside a quote block means the quote (or the
 * selected part of it), anywhere else the Markdown. A selection inside a quote is never offered as Markdown to
 * replace (quote blocks are not rewritten).
 */
function captureTarget(quote?: QuoteTarget, scope: TranslateScope = "any"): Target | null {
  if (quote) {
    return {
      page: quote.page,
      cursor: null,
      quote: quote.text,
      lines: quote.lines,
      choices: [{ what: "quote", label: t("ai.tr.whatPdf", "Selected PDF text"), from: 0, to: 0, text: quote.text }],
    };
  }
  const ed = getEditor();
  if (!ed) return null;
  const page = currentPage.peek().page;
  const note = ed.getValue();
  const sel = ed.getSelection();
  const c = commentAt(note, sel.from);
  const inQuote = quoteBlockAt(note, sel.from, sel.to);
  let noteChoice: Choice | null = null;
  if (!inQuote && sel.to > sel.from && note.slice(sel.from, sel.to).trim()) {
    noteChoice = { what: "note", label: t("ai.tr.whatSelection", "Selected text (Markdown)"), from: sel.from, to: sel.to, text: note.slice(sel.from, sel.to) };
  } else if (c.body.trim()) {
    noteChoice = { what: "note", label: t("ai.tr.whatComment", "Comment text (Markdown)"), from: c.bodyFrom, to: c.bodyTo, text: c.body };
  }
  let quoteChoice: Choice | null = null;
  if (inQuote?.selected) quoteChoice = { what: "quote", label: t("ai.tr.whatQuotePart", "Selected part of the quote"), from: 0, to: 0, text: inQuote.selected };
  else if (c.quote?.trim()) quoteChoice = { what: "quote", label: t("ai.tr.whatQuote", "Quoted PDF text"), from: 0, to: 0, text: c.quote };
  const ordered = inQuote ? [quoteChoice, noteChoice] : [noteChoice, quoteChoice];
  const choices = ordered.filter((x): x is Choice => !!x && (scope === "any" || x.what === scope));
  return { page, cursor: sel.from, quote: c.quote, lines: c.lines, choices };
}

async function enqueueTranslate(target: Target, choice: Choice, pair: Pair, provider: AiProvider, sent?: string): Promise<void> {
  const d: TranslateData = {
    page: target.page,
    what: choice.what,
    cursor: target.cursor,
    from: choice.from,
    to: choice.to,
    text: choice.text,
    quote: target.quote,
    lines: target.lines,
    fromLang: pair.from,
    toLang: pair.to,
    result: null,
    applied: false,
  };
  if (sent === undefined) {
    const p = await promptFor(d);
    sent = `${p.system}\n\n---\n\n${p.user}`;
  }
  const toName = translateLanguage(pair.to)?.native ?? pair.to;
  enqueue<TranslateData>({
    kind: "translate",
    title: t("ai.tr.title", "Translate"),
    subtitle: `p. ${d.page} · → ${toName} · “${excerpt(d.text)}”`,
    page: d.page,
    provider,
    data: d,
    sent,
  });
}

/**
 * One-click "Translate → <preset language>": no window; the source language is detected and the first choice is
 * translated (what the user pointed at, see captureTarget).
 */
export async function quickTranslate(to: string, quote?: QuoteTarget, scope: TranslateScope = "any"): Promise<void> {
  const target = captureTarget(quote, scope);
  if (!target) return;
  const choice = target.choices[0];
  if (!choice) {
    showStatus(t("ai.tr.nothing", "Nothing to translate: select text, or put the cursor in a comment."));
    return;
  }
  const provider = await chooseProvider("translate", t("ai.tr.title", "Translate"));
  if (!provider) return;
  await enqueueTranslate(target, choice, { from: AUTO_LANGUAGE, to }, provider);
}

/** Language picker: the preset target languages (AI settings) first, every other language under "(Other)". */
function LanguageSelect(props: { id: string; value: string; auto?: boolean; onChange: (code: string) => void; testid: string }) {
  const presets = translateTargets.value;
  const option = (l: TranslateLanguage) => (
    <option value={l.code} key={l.code}>
      {l.native}
    </option>
  );
  const pinned = TRANSLATE_LANGUAGES.filter((l) => presets.includes(l.code)).sort((a, b) => presets.indexOf(a.code) - presets.indexOf(b.code));
  const rest = TRANSLATE_LANGUAGES.filter((l) => !presets.includes(l.code));
  return (
    <select id={props.id} class="field field--sm" data-testid={props.testid} value={props.value} onChange={(e) => props.onChange((e.currentTarget as HTMLSelectElement).value)}>
      {props.auto && <option value={AUTO_LANGUAGE}>{t("ai.tr.auto", "Detect language")}</option>}
      {pinned.map(option)}
      {pinned.length ? <optgroup label={t("ai.tr.otherGroup", "(Other)")}>{rest.map(option)}</optgroup> : rest.map(option)}
    </select>
  );
}

function TranslateCompose(props: { target: Target; close: () => void }) {
  const { target } = props;
  const [provider, setProvider] = useProviderChoice("translate");
  const [idx, setIdx] = useState(0);
  const choice = target.choices[idx];
  const [pair, setPair] = useState<Pair>(() => loadPair(choice.what));
  // Each kind of text has its own remembered direction.
  useEffect(() => setPair(loadPair(choice.what)), [choice.what]);

  const data = { page: target.page, what: choice.what, text: choice.text, lines: target.lines, fromLang: pair.from, toLang: pair.to };
  const [sent, setSent] = useState("");
  useEffect(() => {
    let live = true;
    void promptFor(data).then((p) => live && setSent(`${p.system}\n\n---\n\n${p.user}`));
    return () => {
      live = false;
    };
  }, [choice.what, choice.text, pair.from, pair.to]);

  const same = pair.from === pair.to;
  const canRun = !!provider && !same;
  const send = () => {
    if (!provider || same) return;
    savePair(choice.what, pair);
    void enqueueTranslate(target, choice, pair, provider, sent);
    props.close();
  };
  const swap = () => {
    if (pair.from === AUTO_LANGUAGE) return;
    setPair({ from: pair.to, to: pair.from });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div class="dlg-body" data-testid="ai-translate">
        <div class="ai-toolbar">
          <ProviderSelect kind="translate" value={provider} onChange={setProvider} />
        </div>
        {target.choices.length > 1 && (
          <fieldset class="ai-fieldset">
            <legend class="ai-label">{t("ai.tr.what", "Translate")}</legend>
            <div class="ai-checks">
              {target.choices.map((c, i) => (
                <label key={c.what}>
                  <input type="radio" name="ai-tr-what" data-testid={`ai-tr-what-${c.what}`} checked={i === idx} onChange={() => setIdx(i)} />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {choice.what === "quote" ? (
          <blockquote class="ai-quote" data-testid="ai-tr-source">
            {choice.text}
          </blockquote>
        ) : (
          <div class="ai-output ai-output--before ai-tr-source" data-testid="ai-tr-source">
            {choice.text}
          </div>
        )}
        <div class="ai-tr-langs">
          <label class="ai-provider" for="ai-tr-from">
            {t("ai.tr.from", "From")}
          </label>
          <LanguageSelect id="ai-tr-from" testid="ai-tr-from" auto value={pair.from} onChange={(from) => setPair({ ...pair, from })} />
          <button
            type="button"
            class="btn btn--sm"
            data-testid="ai-tr-swap"
            disabled={pair.from === AUTO_LANGUAGE}
            title={t("ai.tr.swap", "Swap languages")}
            aria-label={t("ai.tr.swap", "Swap languages")}
            onClick={swap}
          >
            ⇄
          </button>
          <label class="ai-provider" for="ai-tr-to">
            {t("ai.tr.to", "To")}
          </label>
          <LanguageSelect id="ai-tr-to" testid="ai-tr-to" value={pair.to} onChange={(to) => setPair({ ...pair, to })} />
        </div>
        {same && <p class="ai-note">{t("ai.tr.same", "Choose two different languages.")}</p>}
        <p class="ai-note">
          {choice.what === "note"
            ? t("ai.tr.noteHint", "The translation replaces this text when you apply it. Markdown and quote blocks are kept.")
            : t("ai.tr.quoteHint", "The translation can be added to the note.")}
        </p>
        <SentPreview provider={provider} text={sent} />
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="submit" class="btn btn--primary" data-testid="ai-tr-run" disabled={!canRun}>
          {t("ai.tr.run", "Translate")}
        </button>
      </div>
    </form>
  );
}

/** The Translate window; the translation arrives in the AI panel (and in the editor as a suggestion). */
export async function openTranslateDialog(quote?: QuoteTarget, scope: TranslateScope = "any"): Promise<void> {
  const target = captureTarget(quote, scope);
  if (!target) return;
  if (!target.choices.length) {
    showStatus(t("ai.tr.nothing", "Nothing to translate: select text, or put the cursor in a comment."));
    return;
  }
  await openDialog<null>(t("ai.tr.title", "Translate"), (close) => <TranslateCompose target={target} close={() => close(null)} />, { wide: true });
  getEditor()?.focus();
}
