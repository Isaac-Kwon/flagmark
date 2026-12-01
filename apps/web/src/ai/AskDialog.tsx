// A2 — Ask about the quote under the cursor (or the current page) (docs/LLM.md A.4). Preset questions (explain,
// translate into the UI language, consistency with the page) or a free question; the answer can be put into the
// note right after the comment, or copied.
import { useEffect, useRef, useState } from "preact/hooks";
import { currentPage, showStatus } from "../app/state";
import { lang, t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { getEditor } from "../notes/controller";
import { copyText } from "../notes/exporting";
import { notes } from "../app/state";
import { chat } from "./client";
import { contextAround, insertInNote, notesWritable } from "./docText";
import { LANGUAGE_NAMES_EN, askPrompt, cleanPlainAnswer, commentAt, type AskPreset } from "./tasks";
import { LANG_NAMES } from "../settings/SettingsDialog";
import { AiErrorView, NeedsProvider, ProviderSelect, RunningLine, SentPreview, UsageLine, currentProvider, providerUsable, useAiRun } from "./ui";

interface Target {
  page: number;
  /** Cursor offset when the dialog opened (finds the comment again when inserting the answer). */
  cursor: number;
  quote: string | null;
  lines: { start: number; end: number } | null;
}

function presetLabel(p: AskPreset): string {
  switch (p) {
    case "explain":
      return t("ai.ask.explain", "Explain");
    case "translate":
      return t("ai.ask.translate", "Translate");
    case "consistency":
      return t("ai.ask.consistency", "Check against the page");
    default:
      return t("ai.ask.custom", "Own question");
  }
}

/** Prefilled question for a preset, in the UI language (the user can edit it; the model answers in its language). */
function presetQuestion(p: AskPreset): string {
  switch (p) {
    case "explain":
      return t("ai.ask.q.explain", "Explain this passage in plain words. What does it claim, and what does it assume?");
    case "translate":
      return t("ai.ask.q.translate", "Translate the quoted text into {language}.", { language: LANG_NAMES[lang.value] });
    case "consistency":
      return t("ai.ask.q.consistency", "Is this consistent with the rest of the page (numbers, terms, claims)? Point out contradictions with line numbers.");
    default:
      return "";
  }
}

/** Where the answer goes: after the comment under the original cursor (re-found in the current note). */
function insertAnswer(target: Target, answer: string): boolean {
  const ed = getEditor();
  const note = ed && currentPage.peek().page === target.page ? ed.getValue() : (notes.peek().get(target.page) ?? "");
  const c = commentAt(note, Math.min(target.cursor, note.length));
  const at = c.bodyTo;
  const before = note.slice(0, at);
  const sep = before.trim() === "" ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  // A new paragraph after the comment; the line break after it is only added when the note does not have one there.
  const tail = note.slice(at).startsWith("\n") ? "" : "\n";
  return insertInNote(target.page, at, `${sep}${answer}${tail}`);
}

function AskBody(props: { target: Target; close: () => void }) {
  const { target } = props;
  const provider = currentProvider();
  const { state, run, cancel } = useAiRun();
  const [context, setContext] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const qRef = useRef<HTMLTextAreaElement>(null);
  const langName = LANGUAGE_NAMES_EN[lang.value] ?? "English";

  useEffect(() => {
    let live = true;
    // The quoted lines with some room around them, or the whole page for a page question.
    void contextAround(target.page, target.lines, 20).then((c) => live && setContext(c));
    qRef.current?.focus();
    return () => {
      live = false;
    };
  }, []);

  const prompt = askPrompt({ quote: target.quote, context, question: question.trim() || "…", uiLanguage: langName });
  const canAsk = providerUsable(provider) && !!question.trim() && !state.running;

  const ask = () => {
    if (!provider || !providerUsable(provider) || !question.trim()) return;
    const p = askPrompt({ quote: target.quote, context, question: question.trim(), uiLanguage: langName });
    void run(async (c) => {
      const r = await chat({ provider, system: p.system, messages: [{ role: "user", content: p.user }], effort: "medium", signal: c.signal, onText: c.onText });
      c.addUsage(r.usage ? { model: r.model, ...r.usage } : null);
      return r.text;
    });
  };

  const answer = cleanPlainAnswer(state.text);
  const done = !state.running && !!answer && !state.error;
  const presets: AskPreset[] = target.quote ? ["explain", "translate", "consistency"] : ["explain", "consistency"];

  return (
    <>
      <div class="dlg-body" data-testid="ai-ask">
        <div class="ai-toolbar">
          <ProviderSelect disabled={state.running} />
        </div>
        <NeedsProvider provider={provider} />
        {target.quote ? (
          <blockquote class="ai-quote">{target.quote}</blockquote>
        ) : (
          <p class="ai-note">{t("ai.ask.pageOnly", "No quote at the cursor: the question is about page {page}.", { page: target.page })}</p>
        )}
        <div class="ai-presets" role="group" aria-label={t("ai.ask.presets", "Suggested questions")}>
          {presets.map((p) => (
            <button
              type="button"
              class="btn btn--sm"
              key={p}
              data-testid={`ai-ask-${p}`}
              disabled={state.running}
              onClick={() => {
                setQuestion(presetQuestion(p));
                qRef.current?.focus();
              }}
            >
              {presetLabel(p)}
            </button>
          ))}
        </div>
        <label class="ai-label" for="ai-ask-q">
          {t("ai.ask.question", "Question")}
        </label>
        <textarea
          id="ai-ask-q"
          ref={qRef}
          class="ai-text"
          rows={3}
          data-testid="ai-ask-question"
          value={question}
          onInput={(e) => setQuestion((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              ask();
            }
          }}
        />
        {(state.running || answer) && (
          <>
            <span class="ai-label">{t("ai.ask.answer", "Answer")}</span>
            <div class="ai-output" data-testid="ai-ask-answer" aria-live="polite">
              {answer}
            </div>
          </>
        )}
        <RunningLine state={state} cancel={cancel} />
        {state.error && <AiErrorView error={state.error} provider={provider} />}
        <UsageLine usage={state.usage} />
        <SentPreview provider={provider} text={`${prompt.system}\n\n---\n\n${prompt.user}`} />
      </div>
      <div class="dlg-actions">
        <button
          type="button"
          class="btn"
          disabled={!done}
          onClick={() => void copyText(answer).then((ok) => showStatus(ok ? t("ai.copied", "Copied.") : t("ai.copyFailed", "Could not copy."), ok ? "info" : "error"))}
        >
          {t("ai.copy", "Copy")}
        </button>
        <button
          type="button"
          class="btn"
          data-testid="ai-ask-insert"
          disabled={!done || !notesWritable()}
          onClick={() => {
            if (insertAnswer(target, answer)) props.close();
            else showStatus(t("ai.insertFailed", "Could not add it to the note."), "error");
          }}
        >
          {t("ai.ask.insert", "Add to note")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-ask-send" disabled={!canAsk} onClick={ask}>
          {t("ai.ask.send", "Ask")}
        </button>
      </div>
    </>
  );
}

export async function openAskDialog(): Promise<void> {
  const ed = getEditor();
  const page = currentPage.peek().page;
  const note = ed ? ed.getValue() : (notes.peek().get(page) ?? "");
  const cursor = ed ? ed.getSelection().from : 0;
  const c = commentAt(note, cursor);
  const target: Target = { page, cursor, quote: c.quote, lines: c.lines };
  await openDialog<null>(t("ai.ask.title", "Ask AI"), (close) => <AskBody target={target} close={() => close(null)} />, { wide: true });
  ed?.focus();
}
