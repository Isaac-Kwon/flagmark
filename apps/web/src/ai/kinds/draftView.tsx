// Panel view of a "draft" job: suggestions with editable comments, Add / Dismiss / Add all (docs/LLM.md A.4).
import { useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import type { Aspect, Suggestion } from "../draft";
import { aspectLabel, rangeStr } from "./shared";
import "./kinds-doc.css";

export interface DraftData {
  /** Pages sent (all pages when `whole`). */
  pages: number[];
  whole: boolean;
  aspects: Aspect[];
  suggestions: Suggestion[];
  dropped: number;
  invalid: number;
  /** `total` = number of requests, for "Part i failed". */
  partErrors: Array<{ part: number; total: number; error: { kind: string; message: string } }>;
  notice: string | null;
  rows: Record<string, "added" | "dismissed">;
  rowErrors: Record<string, string>;
}

function DraftView({ job, act }: JobViewProps<DraftData>) {
  // Edited comments by suggestion key; unedited ones show the model's text.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const d = job.data;
  const commentOf = (s: Suggestion) => edits[s.key] ?? s.comment;
  const visible = d.suggestions.filter((s) => d.rows[s.key] !== "dismissed");
  const addable = visible.filter((s) => d.rows[s.key] !== "added" && commentOf(s).trim());
  const doAct = (name: string, args: unknown) => act({ type: "do", name, args });
  const finished = job.status === "done";

  return (
    <div class="kd-view" data-testid="ai-draft-view">
      {d.partErrors.map((e) => (
        <div class="ai-error kd-err" key={e.part}>
          {e.total > 1 && <p>{t("ai.draft.partFailed", "Part {i} failed:", { i: e.part })}</p>}
          <p>{e.error.message}</p>
        </div>
      ))}
      {d.notice && <p class="ai-note">{d.notice}</p>}
      {d.dropped > 0 && (
        <p class="ai-note" data-testid="ai-draft-dropped">
          {t("ai.draft.dropped", "{n} suggestions were dropped because their quote was not found on the page.", { n: d.dropped })}
        </p>
      )}
      {d.invalid > 0 && (
        <p class="ai-note">{t("ai.draft.invalid", "{n} suggestions were ignored because they were incomplete or outside the chosen pages.", { n: d.invalid })}</p>
      )}
      {finished && !d.partErrors.length && !d.notice && d.suggestions.length === 0 && (
        <p class="ai-note" data-testid="ai-draft-none">
          {t("ai.draft.none", "No suggestions.")}
        </p>
      )}
      {visible.length > 0 && (
        <>
          {addable.length > 0 && (
            <div class="kd-bar">
              <button
                type="button"
                class="btn btn--sm"
                data-testid="ai-draft-add-all"
                onClick={() => doAct("addAll", { items: addable.map((s) => ({ key: s.key, comment: commentOf(s).trim() })) })}
              >
                {t("ai.draft.addAll", "Add all ({n})", { n: addable.length })}
              </button>
            </div>
          )}
          <ul class="ai-list" data-testid="ai-draft-results" aria-label={t("ai.draft.results", "Suggestions")}>
            {visible.map((s) => {
              const added = d.rows[s.key] === "added";
              const err = d.rowErrors[s.key];
              return (
                <li key={s.key} class={added ? "ai-item ai-item--done" : "ai-item"} data-testid="ai-draft-item">
                  <div class="ai-item__head">
                    <span class="ai-item__where">{`${s.page}p l${rangeStr(s.lines)}`}</span>
                    <span class="ai-badge">{aspectLabel(s.aspect)}</span>
                    <button type="button" class="btn btn--link" onClick={() => act({ type: "goto", page: s.page })}>
                      {t("ai.draft.goToPage", "Go to page {page}", { page: s.page })}
                    </button>
                  </div>
                  <div class="ai-item__quote">“{s.quote.replace(/\s*\n\s*/g, " ")}”</div>
                  {added ? (
                    <div class="ai-item__text">{commentOf(s)}</div>
                  ) : (
                    <textarea
                      class="ai-text ai-text--sm kd-edit"
                      rows={2}
                      aria-label={t("ai.draft.comment", "Comment")}
                      value={commentOf(s)}
                      onInput={(e) => {
                        const v = (e.currentTarget as HTMLTextAreaElement).value;
                        setEdits((m) => ({ ...m, [s.key]: v }));
                      }}
                    />
                  )}
                  <div class="ai-item__actions">
                    {added ? (
                      <span class="ai-ok">{t("ai.draft.added", "Added")}</span>
                    ) : (
                      <>
                        <button
                          type="button"
                          class="btn btn--sm"
                          data-testid="ai-draft-add"
                          disabled={!commentOf(s).trim()}
                          onClick={() => doAct("add", { key: s.key, comment: commentOf(s).trim() })}
                        >
                          {t("ai.draft.add", "Add to notes")}
                        </button>
                        <button type="button" class="btn btn--sm" data-testid="ai-draft-dismiss" onClick={() => doAct("dismiss", { key: s.key })}>
                          {t("ai.draft.dismiss", "Dismiss")}
                        </button>
                      </>
                    )}
                    {err && (
                      <span class="ai-item__error" role="status">
                        {err}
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

registerJobView<DraftData>("draft", DraftView);

registerJobSummary<DraftData>("draft", (job) => {
  const d = job.data;
  const open = d.suggestions.filter((s) => !d.rows[s.key]);
  if (!open.length) return null;
  return {
    label: t("ai.sum.draft", "Comment suggestions"),
    text: t("ai.sum.draftText", "{n} to review", { n: open.length }),
  };
});
