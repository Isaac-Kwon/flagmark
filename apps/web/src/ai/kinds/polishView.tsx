// Panel view of a polish job: the original comment, the suggestion (streaming, then editable) and [Replace].
// Light imports only: the AI panel window loads every view.
import { useEffect, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { oneLine, registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import type { PolishData } from "./polish";
import "./kinds.css";

function PolishView({ job, act }: JobViewProps<PolishData>) {
  const d = job.data;
  const running = job.status === "running" || job.status === "queued";
  const finished = job.status === "done" && d.result !== null;
  const [edited, setEdited] = useState<string>(d.result ?? "");
  useEffect(() => setEdited(d.result ?? ""), [d.result]);
  return (
    <div class="ai-job" data-testid="ai-polish">
      {d.quote && <blockquote class="ai-quote">{d.quote}</blockquote>}
      <div class="ai-compare">
        <div>
          <span class="ai-label">{t("ai.polish.before", "Your comment")}</span>
          <div class="ai-output ai-output--before" data-testid="ai-polish-before">
            {d.body}
          </div>
        </div>
        <div>
          <span class="ai-label">{t("ai.polish.after", "Suggested")}</span>
          {finished && !d.applied ? (
            <textarea class="ai-text" data-testid="ai-polish-after" rows={4} value={edited} onInput={(e) => setEdited((e.currentTarget as HTMLTextAreaElement).value)} />
          ) : (
            <div class="ai-output" data-testid="ai-polish-after" aria-live="polite">
              {finished ? (d.result ?? "") : job.text}
            </div>
          )}
        </div>
      </div>
      <div class="ai-job__actions">
        <button
          type="button"
          class="btn btn--primary btn--sm"
          data-testid="ai-polish-apply"
          disabled={running || !finished || d.applied || !edited.trim()}
          onClick={() => act({ type: "do", name: "apply", args: { text: edited } })}
        >
          {t("ai.polish.apply", "Replace the comment")}
        </button>
        {d.applied && <span class="ai-job__applied">{t("ai.applied", "Applied")}</span>}
      </div>
    </div>
  );
}

registerJobView<PolishData>("polish", PolishView);

// Finished and not applied: a change suggestion; the preview jumps to the comment, [Apply] replaces it.
registerJobSummary<PolishData>("polish", (job) => {
  const d = job.data;
  if (d.result === null || d.applied || d.rejected || !d.result.trim()) return null;
  return {
    label: t("ai.sum.change", "Change suggestion"),
    text: `p. ${d.page} · “${oneLine(d.body, 32)}” → “${oneLine(d.result, 60)}”`,
    title: d.result,
    primary: { label: t("ai.sum.apply", "Apply"), action: { type: "do", name: "apply", args: { text: d.result } }, testid: "ai-sum-apply" },
    reveal: { type: "do", name: "reveal" },
    dismiss: { type: "do", name: "reject" },
  };
});
