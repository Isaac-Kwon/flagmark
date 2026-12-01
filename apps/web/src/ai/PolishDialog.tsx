// A1 — Polish the comment under the cursor (docs/LLM.md A.4): the rough comment (and its quote, plus the page
// text around it) goes to the provider; the rewrite is shown next to the original and replaces only the comment
// text on [Apply], as one undoable edit. Quote blocks are never touched.
import { useEffect, useState } from "preact/hooks";
import { currentPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { getEditor } from "../notes/controller";
import { chat } from "./client";
import { contextAround, notesWritable, replaceInNote } from "./docText";
import { cleanPlainAnswer, commentAt, polishPrompt } from "./tasks";
import { AiErrorView, NeedsProvider, ProviderSelect, RunningLine, SentPreview, UsageLine, currentProvider, providerUsable, useAiRun } from "./ui";

interface Target {
  page: number;
  from: number;
  to: number;
  body: string;
  quote: string | null;
  lines: { start: number; end: number } | null;
}

/** What [Polish] works on: the editor selection when there is one, else the comment under the cursor. */
function captureTarget(): Target | null {
  const ed = getEditor();
  if (!ed) return null;
  const page = currentPage.peek().page;
  const note = ed.getValue();
  const sel = ed.getSelection();
  const c = commentAt(note, sel.from);
  if (sel.to > sel.from && note.slice(sel.from, sel.to).trim()) {
    return { page, from: sel.from, to: sel.to, body: note.slice(sel.from, sel.to), quote: c.quote, lines: c.lines };
  }
  return { page, from: c.bodyFrom, to: c.bodyTo, body: c.body, quote: c.quote, lines: c.lines };
}

function PolishBody(props: { target: Target; close: () => void }) {
  const { target } = props;
  const provider = currentProvider();
  const { state, run, cancel } = useAiRun();
  const [context, setContext] = useState<string | null | undefined>(undefined);
  const [edited, setEdited] = useState<string | null>(null);
  const prompt = context === undefined ? null : polishPrompt({ quote: target.quote, body: target.body, context });
  const ready = !!provider && !!prompt;

  useEffect(() => {
    let live = true;
    void contextAround(target.page, target.lines, 8).then((c) => live && setContext(c));
    return () => {
      live = false;
    };
  }, []);

  const start = () => {
    if (!provider || !prompt) return;
    setEdited(null);
    void run(async (c) => {
      const r = await chat({ provider, system: prompt.system, messages: [{ role: "user", content: prompt.user }], effort: "low", signal: c.signal, onText: c.onText });
      c.addUsage(r.usage ? { model: r.model, ...r.usage } : null);
      const out = cleanPlainAnswer(r.text);
      setEdited(out);
      return out;
    });
  };
  // Starts right away: choosing the command is the request.
  useEffect(() => {
    if (ready && providerUsable(provider)) start();
  }, [ready]);

  const result = edited ?? cleanPlainAnswer(state.text);
  const apply = () => {
    if (!result.trim()) return;
    if (!replaceInNote(target.page, target.from, target.to, target.body, result)) {
      showStatus(t("ai.polish.changed", "The note changed while the AI was working; nothing was replaced."), "error");
      return;
    }
    props.close();
  };

  return (
    <>
      <div class="dlg-body" data-testid="ai-polish">
        <div class="ai-toolbar">
          <ProviderSelect disabled={state.running} />
        </div>
        <NeedsProvider provider={provider} />
        {target.quote && <blockquote class="ai-quote">{target.quote}</blockquote>}
        <div class="ai-compare">
          <div>
            <span class="ai-label">{t("ai.polish.before", "Your comment")}</span>
            <div class="ai-output ai-output--before" data-testid="ai-polish-before">
              {target.body}
            </div>
          </div>
          <div>
            <label class="ai-label" for="ai-polish-after">
              {t("ai.polish.after", "Suggested")}
            </label>
            {state.running || edited === null ? (
              <div class="ai-output" id="ai-polish-after" data-testid="ai-polish-after" aria-live="polite">
                {result}
              </div>
            ) : (
              <textarea id="ai-polish-after" class="ai-text" data-testid="ai-polish-after" value={edited} rows={8} onInput={(e) => setEdited((e.currentTarget as HTMLTextAreaElement).value)} />
            )}
          </div>
        </div>
        <RunningLine state={state} cancel={cancel} />
        {state.error && <AiErrorView error={state.error} provider={provider} />}
        <UsageLine usage={state.usage} />
        {prompt && <SentPreview provider={provider} text={`${prompt.system}\n\n---\n\n${prompt.user}`} />}
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={start} disabled={state.running || !ready} data-testid="ai-polish-retry">
          {t("ai.retry", "Try again")}
        </button>
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-polish-apply" disabled={state.running || !result.trim() || !notesWritable()} onClick={apply}>
          {t("ai.polish.apply", "Replace the comment")}
        </button>
      </div>
    </>
  );
}

export async function openPolishDialog(): Promise<void> {
  const target = captureTarget();
  if (!target) return;
  if (!target.body.trim()) {
    showStatus(t("ai.polish.empty", "Write a comment first, then polish it."));
    return;
  }
  await openDialog<null>(t("ai.polish.title", "Polish comment"), (close) => <PolishBody target={target} close={() => close(null)} />, { wide: true });
  getEditor()?.focus();
}
