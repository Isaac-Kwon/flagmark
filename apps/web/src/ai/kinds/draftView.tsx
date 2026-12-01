// Panel view of a "draft" job: suggestions with editable comments, Add / Dismiss / Add all (docs/LLM.md A.4).
import { useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import type { Aspect, Suggestion, UnplacedSuggestion } from "../draft";
import { aspectLabel, rangeStr } from "./shared";
import "./kinds-doc.css";

export interface DraftData {
  /** Pages sent (all pages when `whole`). */
  pages: number[];
  whole: boolean;
  aspects: Aspect[];
  suggestions: Suggestion[];
  /** Quotes found on no page of this PDF: shown with the model's text and page (never dropped silently). */
  unplaced?: UnplacedSuggestion[];
  dropped: number;
  invalid: number;
  /** `total` = number of requests, for "Part i failed". */
  partErrors: Array<{ part: number; total: number; error: { kind: string; message: string } }>;
  notice: string | null;
  rows: Record<string, "added" | "dismissed">;
  rowErrors: Record<string, string>;
}

function DraftView({ job, act, remote }: JobViewProps<DraftData>) {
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
      {d.invalid > 0 && (
        <p class="ai-note">{t("ai.draft.invalid", "{n} suggestions were ignored because they were incomplete or outside the chosen pages.", { n: d.invalid })}</p>
      )}
      {finished && !d.partErrors.length && !d.notice && d.suggestions.length === 0 && !(d.unplaced ?? []).length && (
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
                  {s.claimedPage !== undefined && s.claimedPage !== s.page && (
                    <div class="ai-note kd-moved" data-testid="ai-draft-moved">
                      {s.claimedPage === null
                        ? t("ai.draft.movedNoPage", "The AI named no page; the quote is on page {page}.", { page: s.page })
                        : t("ai.draft.moved", "The AI said page {claimed}; the quote is on page {page}.", { claimed: s.claimedPage, page: s.page })}
                    </div>
                  )}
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
      <Unplaced job={job} act={act} remote={remote} />
    </div>
  );
}

/**
 * Suggestions whose quote is on no page of this PDF (paraphrased, or from a scanned page / figure): shown with the
 * model's own text and the page it named, so nothing disappears silently. They can be added as a page comment
 * (with the quoted text in quotation marks), copied, or dismissed.
 */
function Unplaced({ job, act }: JobViewProps<DraftData>) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const d = job.data;
  const list = (d.unplaced ?? []).filter((u) => d.rows[u.key] !== "dismissed");
  if (!list.length) return null;
  const commentOf = (u: UnplacedSuggestion) => edits[u.key] ?? u.comment;
  const copy = (u: UnplacedSuggestion) => {
    try {
      void navigator.clipboard.writeText(`“${u.quote}”\n${commentOf(u)}`);
    } catch {
      /* clipboard not available in this window */
    }
  };
  return (
    <section class="kd-unplaced" aria-label={t("ai.draft.unplaced", "Not found in this PDF")}>
      <p class="ai-label" data-testid="ai-draft-dropped">
        {t("ai.draft.unplacedN", "Not found in this PDF ({n})", { n: list.length })}
      </p>
      <p class="ai-note">
        {t("ai.draft.unplacedHint", "The AI quoted text that is on no page of this PDF (it may be paraphrased, or come from a scanned page or a figure). This is what it wrote:")}
      </p>
      <ul class="ai-list" data-testid="ai-draft-unplaced">
        {list.map((u) => {
          const added = d.rows[u.key] === "added";
          const err = d.rowErrors[u.key];
          return (
            <li key={u.key} class={added ? "ai-item ai-item--done" : "ai-item"} data-testid="ai-draft-unplaced-item">
              <div class="ai-item__head">
                <span class="ai-item__where">
                  {u.page === null ? t("ai.draft.saidNoPage", "AI: no page") : t("ai.draft.saidPage", "AI: page {page}", { page: u.page })}
                </span>
                <span class="ai-badge">{aspectLabel(u.aspect)}</span>
                {u.page !== null && (
                  <button type="button" class="btn btn--link" onClick={() => act({ type: "goto", page: u.page as number })}>
                    {t("ai.draft.goToPage", "Go to page {page}", { page: u.page })}
                  </button>
                )}
              </div>
              <div class="ai-item__quote kd-unplaced__quote">“{u.quote}”</div>
              {added ? (
                <div class="ai-item__text">{commentOf(u)}</div>
              ) : (
                <textarea
                  class="ai-text ai-text--sm kd-edit"
                  rows={2}
                  aria-label={t("ai.draft.comment", "Comment")}
                  value={commentOf(u)}
                  onInput={(e) => {
                    const v = (e.currentTarget as HTMLTextAreaElement).value;
                    setEdits((m) => ({ ...m, [u.key]: v }));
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
                      data-testid="ai-draft-unplaced-add"
                      disabled={!commentOf(u).trim()}
                      onClick={() => act({ type: "do", name: "addUnplaced", args: { key: u.key, comment: commentOf(u).trim() } })}
                    >
                      {t("ai.draft.addAsPageComment", "Add as page comment")}
                    </button>
                    <button type="button" class="btn btn--sm" onClick={() => copy(u)}>
                      {t("ai.copy", "Copy")}
                    </button>
                    <button type="button" class="btn btn--sm" data-testid="ai-draft-unplaced-dismiss" onClick={() => act({ type: "do", name: "dismiss", args: { key: u.key } })}>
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
    </section>
  );
}

registerJobView<DraftData>("draft", DraftView);

registerJobSummary<DraftData>("draft", (job) => {
  const d = job.data;
  const open = [...d.suggestions, ...(d.unplaced ?? [])].filter((s) => !d.rows[s.key]);
  if (!open.length) return null;
  return {
    label: t("ai.sum.draft", "Comment suggestions"),
    text: t("ai.sum.draftText", "{n} to review", { n: open.length }),
  };
});
