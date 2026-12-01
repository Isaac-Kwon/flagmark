// A2 as a background job (docs/LLM.md A.4): ask about the quote of the comment under the notes cursor, or about a
// PDF selection. Presets run right away (quickAsk); the Ask window composes a free question. The answer appears in
// the AI panel, where it can be copied or added to the note.
import { useEffect, useRef, useState } from "preact/hooks";
import { currentPage, notes } from "../../app/state";
import { lang, t } from "../../app/i18n";
import { openDialog } from "../../notes/dialog";
import { getEditor, goToPage } from "../../notes/controller";
import { chat } from "../client";
import { appendToNote, contextAround, insertInNote, numPages, pageLines, pdfTextAvailable } from "../docText";
import { suggestionBlock } from "../draft";
import type { QuoteTarget } from "../entry";
import { enqueue, registerJobKind, type JobKindDef, type RunCtl } from "../jobs";
import { openConversation, runAgent } from "../agent";
import { browserDocSource } from "../agent/browserSource";
import { docTools } from "../agent/docTools";
import { toolsUnsupported } from "../agent/openai";
import { applyToolSettings, budgetFor, exploreText } from "../agent/harnessConfig";
import { contextEvidence } from "../agent/prompt";
import type { AgentStep, Shown } from "../agent/types";
import { exploreEnabled, harnessSettings } from "../store";
import { LANGUAGE_NAMES_EN, askPrompt, cleanPlainAnswer, commentAt, quoteBlockAt, type AskPreset } from "../tasks";
import { ProviderSelect, SentPreview, chooseProvider, useProviderChoice } from "../ui";
import { excerpt } from "./polish";
import "./kinds.css";

export interface AskData {
  page: number;
  /** Notes-cursor offset when asked (finds the comment again when inserting); null for a PDF-selection ask. */
  cursor: number | null;
  quote: string | null;
  lines: { start: number; end: number } | null;
  question: string;
  result: string | null;
  inserted: boolean;
  /** Rejected in the editor or put away from the result strip (the job stays in the panel). */
  rejected?: boolean;
  /** The AI may search and read the document through tools (setting at the time it was asked; docs/LLM.md A.7). */
  explore?: boolean;
  /** Tool calls so far (exploring). */
  steps?: AgentStep[];
  /** Document lines the AI saw: the given context and every tool result (checks the answer's citations). */
  evidence?: Shown[];
  numPages?: number;
  /** The reading limit ran out and the AI had to answer. */
  budgetHit?: boolean;
  /** The provider can't use tools: answered from the page around the quote instead. */
  exploreFallback?: boolean;
}

type Target = Pick<AskData, "page" | "cursor" | "quote" | "lines">;

export function presetLabel(p: AskPreset): string {
  switch (p) {
    case "explain":
      return t("ai.ask.explain", "Explain");
    case "consistency":
      return t("ai.ask.consistency", "Check against the page");
    default:
      return t("ai.ask.custom", "Own question");
  }
}

/** Prefilled question for a preset, in the UI language (the model answers in the language of the question). */
export function presetQuestion(p: AskPreset): string {
  switch (p) {
    case "explain":
      return t("ai.ask.q.explain", "Explain this passage in plain words. What does it claim, and what does it assume?");
    case "consistency":
      return t("ai.ask.q.consistency", "Is this consistent with the rest of the page (numbers, terms, claims)? Point out contradictions with line numbers.");
    default:
      return "";
  }
}

/** Lines of context around the quote. */
const CONTEXT_PAD = 20;

async function promptFor(d: Pick<AskData, "page" | "quote" | "lines" | "question">) {
  // The quoted lines with some room around them, or the whole page for a page question.
  const context = await contextAround(d.page, d.lines, CONTEXT_PAD);
  return askPrompt(
    { quote: d.quote, context, question: d.question.trim() || "…", uiLanguage: LANGUAGE_NAMES_EN[lang.value] ?? "English" },
    harnessSettings.peek().askSystem ?? undefined,
  );
}

/** One request with the page around the quote (no tools). */
async function answerOnce(ctl: RunCtl<AskData>, prompt: { system: string; user: string }): Promise<string> {
  ctl.setSent(`${prompt.system}\n\n---\n\n${prompt.user}`);
  const r = await chat({
    provider: ctl.provider,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    effort: "medium",
    signal: ctl.signal,
    onText: (text) => ctl.setText(cleanPlainAnswer(text)),
    onThinking: ctl.setThinking,
  });
  ctl.addUsage(r.usage ? { model: r.model, ...r.usage } : null);
  return cleanPlainAnswer(r.text);
}

/** The AI looks through the document with tools before answering (docs/LLM.md A.7). */
async function answerExploring(ctl: RunCtl<AskData>, d: AskData, prompt: { system: string; user: string }): Promise<string> {
  const n = numPages();
  // The reviewer's harness settings as they are now (docs/LLM.md A.8).
  const h = harnessSettings.peek();
  const budget = budgetFor(h, ctl.provider.adapter);
  const tools = applyToolSettings(docTools(browserDocSource), h);
  const given = contextEvidence(d.page, (await pageLines(d.page))?.length ?? 0, d.lines, CONTEXT_PAD);
  ctl.patchData((x) => ({ ...x, steps: [], evidence: given, numPages: n, budgetHit: false, exploreFallback: false }));
  const conv = openConversation({
    provider: ctl.provider,
    system: `${prompt.system}\n\n${exploreText(h, { pages: n, maxLines: budget.maxLines, tools: tools.map((x) => x.spec.name) })}`,
    user: prompt.user,
    tools: tools.map((x) => x.spec),
  });
  let turned = false;
  try {
    const r = await runAgent({
      conv,
      tools,
      budget,
      signal: ctl.signal,
      onText: (text) => ctl.setText(cleanPlainAnswer(text)),
      onThinking: ctl.setThinking,
      onSteps: (steps) => ctl.patchData((x) => ({ ...x, steps })),
      onUsage: (u, model) => {
        turned = true;
        ctl.addUsage({ model, input: u.input, output: u.output });
      },
      onSent: ctl.setSent,
    });
    ctl.patchData((x) => ({ ...x, evidence: [...given, ...r.shown], budgetHit: r.budgetHit }));
    return cleanPlainAnswer(r.text);
  } catch (e) {
    // A server without tool support rejects the first request: answer the usual way instead.
    if (!turned && ctl.provider.adapter === "openai" && toolsUnsupported(e)) {
      ctl.patchData((x) => ({ ...x, exploreFallback: true }));
      return answerOnce(ctl, prompt);
    }
    throw e;
  }
}

/** Where the answer goes: after the comment under the original cursor, or appended (with a quote block) for a PDF selection. */
function insertAnswer(d: AskData, answer: string): boolean {
  if (d.cursor === null) {
    const block = d.quote && d.lines ? suggestionBlock({ lines: d.lines, quote: d.quote }, answer) : answer.trim();
    return appendToNote(d.page, block);
  }
  const ed = getEditor();
  const note = ed && currentPage.peek().page === d.page ? ed.getValue() : (notes.peek().get(d.page) ?? "");
  const c = commentAt(note, Math.min(d.cursor, note.length));
  const at = c.bodyTo;
  const before = note.slice(0, at);
  const sep = before.trim() === "" ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  // A new paragraph after the comment; the line break after it is only added when the note does not have one there.
  const tail = note.slice(at).startsWith("\n") ? "" : "\n";
  return insertInNote(d.page, at, `${sep}${answer}${tail}`);
}

const def: JobKindDef<AskData> = {
  kind: "ask",
  async run(ctl) {
    const d = ctl.data();
    const prompt = await promptFor(d);
    // Exploring needs the PDF text in this window (a detached Notes window has none).
    // Exploring also needs at least one tool the reviewer left on.
    const explore = d.explore && pdfTextAvailable() && applyToolSettings(docTools(browserDocSource), harnessSettings.peek()).length > 0;
    const out = explore ? await answerExploring(ctl, d, prompt) : await answerOnce(ctl, prompt);
    ctl.setText(out);
    ctl.patchData((x) => ({ ...x, result: out }));
  },
  reset: (d) => ({ ...d, result: null, inserted: false, rejected: false, steps: undefined, evidence: undefined, budgetHit: false, exploreFallback: false }),
  async act(ctx, name, args) {
    if (name === "reveal") {
      // Where the question came from: the comment under the cursor then, or the page of the PDF selection.
      const d = ctx.job.data;
      await goToPage(d.page);
      const ed = getEditor();
      if (ed && d.cursor !== null) ed.focusAt(Math.min(d.cursor, ed.getValue().length));
      return;
    }
    if (name === "reject") {
      ctx.patchData((x) => ({ ...x, rejected: true }));
      ctx.markSeen();
      return;
    }
    if (name !== "insert") return;
    const d = ctx.job.data;
    const text = String((args as { text?: string } | undefined)?.text ?? d.result ?? "");
    if (!text.trim()) return;
    if (!insertAnswer(d, text)) {
      ctx.setNote({ kind: "error", text: t("ai.insertFailed", "Could not add it to the note.") });
      return;
    }
    ctx.patchData((x) => ({ ...x, inserted: true }));
    ctx.markSeen();
    ctx.setNote({ kind: "info", text: t("ai.ask.inserted", "Added to the note on page {page}.", { page: d.page }) });
  },
};
registerJobKind(def);

/** The target of an Ask: a PDF selection, or the comment under the notes cursor. */
function captureTarget(quote?: QuoteTarget): Target {
  if (quote) return { page: quote.page, cursor: null, quote: quote.text, lines: quote.lines };
  const ed = getEditor();
  const page = currentPage.peek().page;
  const note = ed ? ed.getValue() : (notes.peek().get(page) ?? "");
  const sel = ed ? ed.getSelection() : { from: 0, to: 0 };
  const cursor = sel.from;
  const c = commentAt(note, cursor);
  // Part of a quote selected: ask about that part (the answer still goes after the comment).
  const part = quoteBlockAt(note, sel.from, sel.to)?.selected;
  return { page, cursor, quote: part ?? c.quote, lines: c.lines };
}

async function enqueueAsk(target: Target, question: string, provider: Parameters<typeof enqueue>[0]["provider"]): Promise<void> {
  const data: AskData = { ...target, question, result: null, inserted: false, explore: exploreEnabled.peek() };
  const prompt = await promptFor(data);
  enqueue<AskData>({
    kind: "ask",
    title: t("ai.ask.title", "Ask AI"),
    subtitle: `p. ${data.page} · ${excerpt(question)}`,
    page: data.page,
    provider,
    data,
    sent: `${prompt.system}\n\n---\n\n${prompt.user}`,
  });
}

/** A preset question, queued right away (provider: the default, or asked). */
export async function quickAsk(preset: Exclude<AskPreset, "custom">, quote?: QuoteTarget): Promise<void> {
  const target = captureTarget(quote);
  const provider = await chooseProvider("ask", t("ai.ask.title", "Ask AI"));
  if (!provider) return;
  await enqueueAsk(target, presetQuestion(preset), provider);
}

function AskCompose(props: { target: Target; close: () => void }) {
  const { target } = props;
  const [provider, setProvider] = useProviderChoice("ask");
  const [context, setContext] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const qRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let live = true;
    void contextAround(target.page, target.lines, 20).then((c) => live && setContext(c));
    qRef.current?.focus();
    return () => {
      live = false;
    };
  }, []);

  const prompt = askPrompt(
    { quote: target.quote, context, question: question.trim() || "…", uiLanguage: LANGUAGE_NAMES_EN[lang.value] ?? "English" },
    harnessSettings.value.askSystem ?? undefined,
  );
  const canAsk = !!provider && !!question.trim();
  const send = () => {
    if (!provider || !question.trim()) return;
    void enqueueAsk(target, question.trim(), provider);
    props.close();
  };
  const presets: Exclude<AskPreset, "custom">[] = ["explain", "consistency"];

  return (
    <>
      <div class="dlg-body" data-testid="ai-ask">
        <div class="ai-toolbar">
          <ProviderSelect kind="ask" value={provider} onChange={setProvider} />
        </div>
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
              send();
            }
          }}
        />
        <SentPreview provider={provider} text={`${prompt.system}\n\n---\n\n${prompt.user}`} />
        {exploreEnabled.value && (
          <p class="ai-note" data-testid="ai-ask-explore-note">
            {t("ai.ask.exploreNote", "The AI may also search and read other parts of the document. What it reads is listed on the task card.")}
          </p>
        )}
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-ask-send" disabled={!canAsk} onClick={send}>
          {t("ai.ask.send", "Ask")}
        </button>
      </div>
    </>
  );
}

/** The Ask window: compose a question; the answer arrives in the AI panel. */
export async function openAskDialog(quote?: QuoteTarget): Promise<void> {
  const target = captureTarget(quote);
  await openDialog<null>(t("ai.ask.title", "Ask AI"), (close) => <AskCompose target={target} close={() => close(null)} />, { wide: true });
  getEditor()?.focus();
}
