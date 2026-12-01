// Panel view of an ask job: quote, question, answer (streaming) and [Copy] / [Add to note].
// Light imports only: the AI panel window loads every view.
import { t } from "../../app/i18n";
import { oneLine, registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import { citationStats, findCitations } from "../agent/cite";
import type { AgentStep } from "../agent/types";
import type { AskData } from "./ask";
import "./kinds.css";

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard not available in this window */
  }
}

/** One tool call as a line of the card ("Searched “τ” · 4 found"). */
function stepLabel(s: AgentStep): string {
  const i = s.input;
  const str = (k: string) => String(i[k] ?? "");
  let label: string;
  switch (s.tool) {
    case "search_text":
      label = t("ai.step.search", "Searched “{q}”", { q: str("query") });
      break;
    case "find_label":
      label = t("ai.step.label", "Looked up “{label}”", { label: str("label") });
      break;
    case "read_lines": {
      const r = s.shown?.[0];
      label = t("ai.step.read", "Read p. {page}, lines {from}–{to}", { page: r?.page ?? str("page"), from: r?.from ?? str("from"), to: r?.to ?? str("to") });
      break;
    }
    case "outline":
      label = t("ai.step.outline", "Read the outline");
      break;
    default:
      label = s.tool;
  }
  if (s.repeated) return `${label} · ${t("ai.step.repeated", "repeated")}`;
  if (s.isError) return `${label} · ${t("ai.step.failed", "failed")}`;
  if (s.hits !== undefined) return `${label} · ${t("ai.step.hits", "{n} found", { n: s.hits })}`;
  return label;
}

function Steps({ steps, running }: { steps: AgentStep[]; running: boolean }) {
  return (
    <details class="ai-steps" data-testid="ai-ask-steps" open={running || undefined}>
      <summary>{t("ai.ask.steps", "Looked through the document ({n})", { n: steps.length })}</summary>
      <ol class="ai-steps__list">
        {steps.map((s, i) => (
          <li key={i} class={s.isError ? "ai-steps__err" : undefined} title={s.error}>
            {stepLabel(s)}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** The answer with its citations ([p.5 L12]) as links to the page; citations of lines the AI never saw are marked. */
function Answer({ text, d, act }: { text: string; d: AskData; act: JobViewProps<AskData>["act"] }) {
  if (!d.evidence || !d.numPages) return <>{text}</>;
  const cites = findCitations(text, d.evidence, d.numPages);
  if (!cites.length) return <>{text}</>;
  const out: (string | preact.JSX.Element)[] = [];
  let at = 0;
  cites.forEach((c, i) => {
    if (c.start > at) out.push(text.slice(at, c.start));
    const ok = c.refs.every((r) => r.verified);
    const page = c.refs[0]?.page;
    out.push(
      <button
        type="button"
        key={i}
        class={`ai-cite${ok ? "" : " ai-cite--unverified"}`}
        data-testid="ai-cite"
        data-verified={ok ? "true" : "false"}
        title={ok ? t("ai.cite.goto", "Go to page {p}", { p: page }) : t("ai.cite.unverified", "Not among the text the AI read: check this yourself.")}
        disabled={!page || page > d.numPages!}
        onClick={() => page && act({ type: "goto", page })}
      >
        {text.slice(c.start, c.end)}
      </button>,
    );
    at = c.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

function AskView({ job, act }: JobViewProps<AskData>) {
  const d = job.data;
  const running = job.status === "running" || job.status === "queued";
  const answer = d.result ?? job.text;
  const done = job.status === "done" && !!d.result;
  const unverified = done && d.evidence && d.numPages ? citationStats(findCitations(answer, d.evidence, d.numPages)).unverified : 0;
  return (
    <div class="ai-job" data-testid="ai-ask">
      {d.quote && <blockquote class="ai-quote">{d.quote}</blockquote>}
      <span class="ai-label">{t("ai.ask.question", "Question")}</span>
      <div class="ai-output ai-output--before" data-testid="ai-ask-question">
        {d.question}
      </div>
      {!!d.steps?.length && <Steps steps={d.steps} running={running} />}
      {d.exploreFallback && (
        <p class="ai-note" data-testid="ai-ask-explore-fallback">
          {t("ai.ask.exploreFallback", "This AI cannot use tools, so it answered from the page around the quote.")}
        </p>
      )}
      {(running || answer) && (
        <>
          <span class="ai-label">{t("ai.ask.answer", "Answer")}</span>
          <div class="ai-output" data-testid="ai-ask-answer" aria-live="polite">
            {done ? <Answer text={answer} d={d} act={act} /> : answer}
          </div>
        </>
      )}
      {done && d.budgetHit && (
        <p class="ai-note" data-testid="ai-ask-budget">
          {t("ai.ask.budgetHit", "The reading limit was reached; the answer may be incomplete.")}
        </p>
      )}
      {unverified > 0 && (
        <p class="ai-note ai-note--warn" data-testid="ai-ask-unverified">
          {t("ai.ask.unverified", "Citations not among the text the AI read: {n}. Check them yourself.", { n: unverified })}
        </p>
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
