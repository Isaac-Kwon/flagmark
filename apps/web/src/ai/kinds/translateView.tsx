// Panel view of a translate job: the source text, the languages, the translation (streaming, then editable) and
// [Copy] / [Replace the text] (Markdown from the notes) or [Add to note] (quoted PDF text).
// Light imports only: the AI panel window loads every view.
import { useEffect, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { oneLine, registerJobSummary, registerJobView, type JobViewProps } from "../jobView";
import { AUTO_LANGUAGE, translateLanguage } from "../languages";
import type { TranslateData } from "./translate";
import "./kinds.css";

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard not available in this window */
  }
}

/** "한국어 → English", or "→ English" when the source language was detected. */
export function directionLabel(d: Pick<TranslateData, "fromLang" | "toLang">): string {
  const name = (code: string) => translateLanguage(code)?.native ?? code;
  return d.fromLang === AUTO_LANGUAGE ? `→ ${name(d.toLang)}` : `${name(d.fromLang)} → ${name(d.toLang)}`;
}

const applyLabel = (d: TranslateData) => (d.what === "note" ? t("ai.tr.apply", "Replace the text") : t("ai.ask.insert", "Add to note"));

function TranslateView({ job, act }: JobViewProps<TranslateData>) {
  const d = job.data;
  const running = job.status === "running" || job.status === "queued";
  const finished = job.status === "done" && d.result !== null;
  const [edited, setEdited] = useState<string>(d.result ?? "");
  useEffect(() => setEdited(d.result ?? ""), [d.result]);
  return (
    <div class="ai-job" data-testid="ai-translate-job">
      <span class="ai-label">{directionLabel(d)}</span>
      <div class="ai-compare">
        <div>
          <span class="ai-label">{d.what === "note" ? t("ai.tr.original", "Original") : t("ai.tr.whatQuote", "Quoted PDF text")}</span>
          <div class="ai-output ai-output--before" data-testid="ai-tr-before">
            {d.text}
          </div>
        </div>
        <div>
          <span class="ai-label">{t("ai.tr.translation", "Translation")}</span>
          {finished && !d.applied ? (
            <textarea class="ai-text" data-testid="ai-tr-after" rows={4} value={edited} onInput={(e) => setEdited((e.currentTarget as HTMLTextAreaElement).value)} />
          ) : (
            <div class="ai-output" data-testid="ai-tr-after" aria-live="polite">
              {finished ? (d.result ?? "") : job.text}
            </div>
          )}
        </div>
      </div>
      <div class="ai-job__actions">
        <button type="button" class="btn btn--sm" data-testid="ai-tr-copy" disabled={!finished || !edited.trim()} onClick={() => void copy(edited)}>
          {t("ai.copy", "Copy")}
        </button>
        <button
          type="button"
          class="btn btn--primary btn--sm"
          data-testid="ai-tr-apply"
          disabled={running || !finished || d.applied || !edited.trim()}
          onClick={() => act({ type: "do", name: "apply", args: { text: edited } })}
        >
          {applyLabel(d)}
        </button>
        {d.applied && <span class="ai-job__applied">{t("ai.applied", "Applied")}</span>}
      </div>
    </div>
  );
}

registerJobView<TranslateData>("translate", TranslateView);

registerJobSummary<TranslateData>("translate", (job) => {
  const d = job.data;
  if (d.result === null || d.applied || d.rejected || !d.result.trim()) return null;
  return {
    label: t("ai.tr.translation", "Translation"),
    text: `p. ${d.page} · ${directionLabel(d)} · ${oneLine(d.result, 70)}`,
    title: d.result,
    primary: { label: applyLabel(d), action: { type: "do", name: "apply", args: { text: d.result } }, testid: "ai-sum-apply" },
    reveal: { type: "do", name: "reveal" },
    dismiss: { type: "do", name: "reject" },
  };
});
