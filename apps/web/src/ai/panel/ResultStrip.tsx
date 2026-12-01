// Result strip (docs/LLM.md A.6): finished AI results that still want the user, one line each, right under the
// notes editor while the AI panel is collapsed (or lives in its own window). No card to open: the line says what
// came back ("Change suggestion: p. 3 · “rough…” → “clear…”"), clicking it goes to the original place, and the
// one-click action (Apply / Add to note) is next to it. ✕ puts it away (the job stays in the panel).
// Failed jobs show here too, with Try again. Nothing is written to the notes without a click.
import { t } from "../../app/i18n";
import { IconButton } from "../../app/IconButton";
import { jobSummary, oneLine, type JobSummary } from "../jobView";
import type { AiJob, JobAction } from "../jobs";
import { viewsRev } from "./AiPanel";
import { openJobCard } from "./panelState";

/** Rows shown at once; the rest are behind "+n more" (opens the panel). */
const MAX_ROWS = 3;

interface Row {
  job: AiJob;
  sum: JobSummary;
  failed: boolean;
}

/** Finished jobs that are not looked at yet and still offer something (or failed), newest first. */
export function pendingResults(list: readonly AiJob[]): Row[] {
  const rows: Row[] = [];
  for (const job of list) {
    if (job.seen) continue;
    if (job.status === "error") {
      rows.push({
        job,
        failed: true,
        sum: {
          label: t("ai.sum.failed", "Failed"),
          text: `${job.title} · ${oneLine(job.error?.message ?? "", 70)}`,
          title: job.error?.message,
          primary: { label: t("ai.job.retry", "Try again"), action: { type: "retry" }, testid: "ai-sum-retry" },
        },
      });
      continue;
    }
    const sum = jobSummary(job);
    if (sum) rows.push({ job, sum, failed: false });
  }
  return rows.sort((a, b) => (b.job.finishedAt ?? 0) - (a.job.finishedAt ?? 0));
}

export function ResultStrip(props: { jobs: readonly AiJob[]; act: (job: AiJob, a: JobAction) => void }) {
  // Summaries come with the lazily loaded kind views: re-render when they arrive.
  void viewsRev.value;
  const rows = pendingResults(props.jobs);
  if (!rows.length) return null;
  const shown = rows.slice(0, MAX_ROWS);
  const more = rows.length - shown.length;
  return (
    <ul class="aip-strip" data-testid="ai-strip" aria-label={t("ai.sum.label", "AI results")}>
      {shown.map(({ job, sum, failed }) => (
        <li class={failed ? "aip-strip__row is-failed" : "aip-strip__row"} key={job.id} data-testid="ai-strip-row" data-kind={job.kind}>
          <span class="aip-strip__tag">{sum.label}</span>
          <button
            type="button"
            class="aip-strip__text"
            data-testid="ai-strip-reveal"
            title={sum.reveal ? `${t("ai.sum.reveal", "Go to the original")}\n\n${sum.title ?? sum.text}` : (sum.title ?? sum.text)}
            onClick={() => (sum.reveal ? props.act(job, sum.reveal) : openJobCard(job.id))}
          >
            {sum.text}
          </button>
          {sum.primary && (
            <button
              type="button"
              class="btn btn--primary btn--sm"
              data-testid={sum.primary.testid ?? "ai-sum-primary"}
              // A successful Apply / Add marks the job seen (the row goes); a failure keeps it with the reason.
              onClick={() => props.act(job, sum.primary!.action)}
            >
              {sum.primary.label}
            </button>
          )}
          {job.note?.kind === "error" && (
            <span class="aip-strip__err" role="alert">
              {job.note.text}
            </span>
          )}
          <IconButton icon="more" size="sm" data-testid="ai-strip-details" label={t("ai.sum.details", "Details")} onClick={() => openJobCard(job.id)} />
          <IconButton icon="x" size="sm" data-testid="ai-strip-dismiss" label={t("ai.sum.dismiss", "Put away (stays in the AI panel)")} onClick={() => props.act(job, sum.dismiss ?? { type: "seen" })} />
        </li>
      ))}
      {more > 0 && (
        <li class="aip-strip__more">
          <button type="button" class="btn btn--link" onClick={() => openJobCard(rows[MAX_ROWS].job.id)}>
            {t("ai.sum.more", "+{n} more in the AI panel", { n: more })}
          </button>
        </li>
      )}
    </ul>
  );
}
