// Panel view of an ask job: quote, question, answer (streaming) and [Copy] / [Add to note].
// Light imports only: the AI panel window loads every view.
import { t } from "../../app/i18n";
import { oneLine, registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import type { AskData } from "./ask";
import "./kinds.css";

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard not available in this window */
  }
}

function AskView({ job, act }: JobViewProps<AskData>) {
  const d = job.data;
  const running = job.status === "running" || job.status === "queued";
  const answer = d.result ?? job.text;
  const done = job.status === "done" && !!d.result;
  return (
    <div class="ai-job" data-testid="ai-ask">
      {d.quote && <blockquote class="ai-quote">{d.quote}</blockquote>}
      <span class="ai-label">{t("ai.ask.question", "Question")}</span>
      <div class="ai-output ai-output--before" data-testid="ai-ask-question">
        {d.question}
      </div>
      {(running || answer) && (
        <>
          <span class="ai-label">{t("ai.ask.answer", "Answer")}</span>
          <div class="ai-output" data-testid="ai-ask-answer" aria-live="polite">
            {answer}
          </div>
        </>
      )}
      <div class="ai-job__actions">
        <button type="button" class="btn btn--sm" data-testid="ai-ask-copy" disabled={!done} onClick={() => void copy(answer)}>
          {t("ai.copy", "Copy")}
        </button>
        <button type="button" class="btn btn--primary btn--sm" data-testid="ai-ask-insert" disabled={!done || d.inserted} onClick={() => act({ type: "do", name: "insert", args: { text: answer } })}>
          {t("ai.ask.insert", "Add to note")}
        </button>
        {d.inserted && <span class="ai-job__applied">{t("ai.applied", "Applied")}</span>}
      </div>
    </div>
  );
}

registerJobView<AskData>("ask", AskView);

registerJobSummary<AskData>("ask", (job) => {
  const d = job.data;
  if (!d.result || d.inserted || d.rejected) return null;
  return {
    label: t("ai.sum.answer", "Answer"),
    text: `p. ${d.page} · ${oneLine(d.result, 90)}`,
    title: d.result,
    primary: { label: t("ai.ask.insert", "Add to note"), action: { type: "do", name: "insert", args: { text: d.result } }, testid: "ai-sum-insert" },
    reveal: { type: "do", name: "reveal" },
    dismiss: { type: "do", name: "reject" },
  };
});
