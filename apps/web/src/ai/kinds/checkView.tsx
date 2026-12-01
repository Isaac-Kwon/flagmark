// Panel view of a "check" job: verdict filter, results with badges, per-row "Add to note" (docs/LLM.md A.4).
import { useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import { isActive } from "../jobs";
import { VERDICTS, type CheckItem, type CheckResult, type Verdict } from "../check";
import { excerpt, rangeStr, verdictLabel } from "./shared";
import "./kinds-doc.css";

export type CheckRowStatus = { kind: "added" } | { kind: "error"; message: string };

export interface CheckData {
  items: CheckItem[];
  /** Batches the run sends (for "Part i failed"). */
  parts: number;
  results: Record<string, CheckResult>;
  failedIds: string[];
  partErrors: Array<{ part: number; error: { kind: string; message: string } }>;
  invalid: number;
  rows: Record<string, CheckRowStatus>;
}

const BADGE: Record<Verdict, string> = {
  addressed: "ai-badge ai-badge--good",
  partly: "ai-badge ai-badge--warn",
  not_addressed: "ai-badge ai-badge--bad",
  removed: "ai-badge",
  unclear: "ai-badge",
};

function CheckView({ job, act }: JobViewProps<CheckData>) {
  const [filter, setFilter] = useState<Verdict | "all">("all");
  const d = job.data;
  const running = isActive(job);
  const failed = new Set(d.failedIds);
  const checked = d.items.filter((it) => d.results[it.id] || failed.has(it.id));
  const counts = new Map<Verdict, number>();
  for (const r of Object.values(d.results)) counts.set(r.verdict, (counts.get(r.verdict) ?? 0) + 1);
  const visible = checked.filter((it) => filter === "all" || d.results[it.id]?.verdict === filter);
  const addable = visible.filter((it) => {
    const r = d.results[it.id];
    return r && !r.missing && d.rows[it.id]?.kind !== "added";
  });
  const doAct = (name: string, args: unknown) => act({ type: "do", name, args });

  return (
    <div class="kd-view" data-testid="ai-check-view">
      {d.partErrors.map((e) => (
        <div class="ai-error kd-err" key={e.part}>
          {d.parts > 1 && <p>{t("ai.check.partFailed", "Part {i} failed:", { i: e.part })}</p>}
          <p>{e.error.message}</p>
        </div>
      ))}
      {d.invalid > 0 && (
        <p class="ai-note" data-testid="ai-check-invalid">
          {t("ai.check.invalid", "{n} results from the model were ignored because they did not match a comment.", { n: d.invalid })}
        </p>
      )}
      {checked.length > 0 && (
        <>
          <div class="ai-chips" role="group" aria-label={t("ai.check.filter", "Show")}>
            <button type="button" class={filter === "all" ? "ai-chip ai-chip--on" : "ai-chip"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              {t("ai.check.all", "All")} <span class="ai-chip__n">{checked.length}</span>
            </button>
            {VERDICTS.filter((v) => counts.get(v)).map((v) => (
              <button
                type="button"
                key={v}
                class={filter === v ? "ai-chip ai-chip--on" : "ai-chip"}
                aria-pressed={filter === v}
                data-verdict={v}
                onClick={() => setFilter(filter === v ? "all" : v)}
              >
                {verdictLabel(v)} <span class="ai-chip__n">{counts.get(v)}</span>
              </button>
            ))}
          </div>
          {addable.length > 0 && (
            <div class="kd-bar">
              <button
                type="button"
                class="btn btn--sm"
                data-testid="ai-check-add-all"
                disabled={running}
                onClick={() => doAct("addAll", { ids: addable.map((it) => it.id) })}
              >
                {t("ai.check.addAll", "Add all ({n})", { n: addable.length })}
              </button>
            </div>
          )}
          <ul class="ai-list" data-testid="ai-check-results" aria-label={t("ai.check.results", "Results")}>
            {visible.map((it) => {
              const r = d.results[it.id];
              const st = d.rows[it.id];
              const moved = it.foundPage !== null && it.foundPage !== undefined;
              const lost = !it.found && !!it.quote.trim();
              const where = moved ? it.lines : (it.foundLines ?? it.lines);
              return (
                <li key={it.id} class={st?.kind === "added" ? "ai-item ai-item--done" : "ai-item"} data-testid="ai-check-item" data-verdict={r?.verdict ?? "failed"}>
                  <div class="ai-item__head">
                    <span class="ai-item__where">{where ? `${it.page}p l${rangeStr(where)}` : `${it.page}p`}</span>
                    {r ? <span class={BADGE[r.verdict]}>{verdictLabel(r.verdict)}</span> : <span class="ai-badge">{t("ai.check.notChecked", "Not checked")}</span>}
                    {moved && (
                      <span class="ai-badge ai-badge--warn" data-testid="ai-check-moved">
                        {t("ai.check.movedTo", "Now on p. {page} l{lines}", { page: it.foundPage as number, lines: rangeStr(it.foundLines!) })}
                      </span>
                    )}
                    {lost && (
                      <span class="ai-badge" data-testid="ai-check-lost">
                        {t("ai.check.notInPdf", "Not found in this PDF")}
                      </span>
                    )}
                  </div>
                  {/* A quote found nowhere is shown in full: it is the only trace of where the comment was. */}
                  {it.quote.trim() && <div class={lost ? "ai-item__quote kd-lost-quote" : "ai-item__quote"}>“{lost ? it.quote : excerpt(it.quote)}”</div>}
                  {it.body.trim() && <div class="ai-item__text">{excerpt(it.body, 240)}</div>}
                  {r && r.missing && <div class="ai-item__reason ai-note">{t("ai.check.missing", "The model returned no result for this comment.")}</div>}
                  {r && !r.missing && r.reason && <div class="ai-item__reason">{r.reason}</div>}
                  {r && r.evidence && <div class="ai-item__evidence">“{excerpt(r.evidence, 240)}”</div>}
                  <div class="ai-item__actions">
                    {r && !r.missing && st?.kind !== "added" && (
                      <button type="button" class="btn btn--sm" data-testid="ai-check-add" disabled={running} onClick={() => doAct("add", { id: it.id })}>
                        {t("ai.check.add", "Add to note")}
                      </button>
                    )}
                    {st?.kind === "added" && <span class="ai-ok">{t("ai.check.added", "Added")}</span>}
                    {moved && (
                      <button type="button" class="btn btn--link" data-testid="ai-check-goto-moved" onClick={() => act({ type: "goto", page: it.foundPage as number })}>
                        {t("ai.check.goToMoved", "Go to page {page} (where it is now)", { page: it.foundPage as number })}
                      </button>
                    )}
                    <button type="button" class="btn btn--link" onClick={() => act({ type: "goto", page: it.page })}>
                      {t("ai.check.goToPage", "Go to page {page}", { page: it.page })}
                    </button>
                    {st?.kind === "error" && (
                      <span class="ai-item__error" role="status">
                        {st.message}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

registerJobView<CheckData>("check", CheckView);

// Verdicts not yet added to the notes: the card opens on click.
registerJobSummary<CheckData>("check", (job) => {
  const d = job.data;
  const open = Object.values(d.results).filter((r) => !r.missing && d.rows[r.id]?.kind !== "added");
  if (!open.length) return null;
  const notAddressed = open.filter((r) => r.verdict === "not_addressed" || r.verdict === "partly").length;
  return {
    label: t("ai.sum.check", "Check"),
    text: t("ai.sum.checkText", "{n} verdicts · {k} not or partly addressed", { n: open.length, k: notAddressed }),
  };
});
