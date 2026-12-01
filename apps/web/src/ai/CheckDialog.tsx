// A3 dialog: "Check comments against this PDF" (docs/LLM.md A.4). For a review imported onto a new edition (§4.8),
// asks the model, comment by comment, whether the current text addresses it. A verdict can be added to the note as
// one line after the comment; nothing is written without a click.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { LineRange } from "@pdf-reviewer/core";
import { currentPage, doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { getEditor, goToPage } from "../notes/controller";
import { AiError, chat, isAbort } from "./client";
import { hasKey } from "./store";
import type { AiProvider } from "./config";
import { insertInNote, notesWritable, pageLines, pdfTextAvailable } from "./docText";
import { parseJsonLoose } from "./tasks";
import {
  CHECK_SCHEMA,
  CHECK_SYSTEM,
  VERDICTS,
  batchCheckItems,
  buildCheckItem,
  checkPrompt,
  checkUserMessage,
  collectQuotedComments,
  isFatalAiErrorKind,
  parseCheckResults,
  planVerdictInsertion,
  verdictLine,
  type CheckItem,
  type CheckResult,
  type Verdict,
} from "./check";
import { AiErrorView, NeedsProvider, ProviderSelect, RunningLine, SentPreview, UsageLine, currentProvider, useAiRun } from "./ui";

/** Menu enabling: a document is open, its PDF text is readable here, and it has at least one quoted comment. */
export function checkAvailable(): boolean {
  return !!doc.value && pdfTextAvailable() && collectQuotedComments(notes.value).length > 0;
}

export function openCheckDialog(): Promise<null> {
  return openDialog<null>(t("ai.check.title", "Check comments against this PDF"), (close) => <CheckBody close={() => close(null)} />, { wide: true });
}

export function verdictLabel(v: Verdict): string {
  switch (v) {
    case "addressed":
      return t("ai.check.verdict.addressed", "Addressed");
    case "partly":
      return t("ai.check.verdict.partly", "Partly addressed");
    case "not_addressed":
      return t("ai.check.verdict.notAddressed", "Not addressed");
    case "removed":
      return t("ai.check.verdict.removed", "Passage removed");
    case "unclear":
      return t("ai.check.verdict.unclear", "Unclear");
  }
}

const BADGE: Record<Verdict, string> = {
  addressed: "ai-badge ai-badge--good",
  partly: "ai-badge ai-badge--warn",
  not_addressed: "ai-badge ai-badge--bad",
  removed: "ai-badge",
  unclear: "ai-badge",
};

export function providerReady(p: AiProvider | null): p is AiProvider {
  return !!p && !!p.model && (p.adapter !== "anthropic" || hasKey(p));
}

/** The note text as the editor has it (the shown page) or as stored. */
export function currentNoteText(page: number): string {
  const ed = getEditor();
  return ed && currentPage.peek().page === page ? ed.getValue() : (notes.peek().get(page) ?? "");
}

export function excerpt(s: string, max = 160): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

export const rangeStr = (l: LineRange) => (l.end > l.start ? `${l.start}-${l.end}` : `${l.start}`);

type RowStatus = { kind: "added" } | { kind: "error"; message: string };

function CheckBody(props: { close: () => void }) {
  const provider = currentProvider();
  const ai = useAiRun();
  const pdfOk = pdfTextAvailable();
  // Snapshot of the comments when the dialog opens; insertion re-locates each comment in the live note.
  const comments = useMemo(() => collectQuotedComments(notes.peek()), []);
  const [items, setItems] = useState<CheckItem[] | null>(null);
  const [results, setResults] = useState<Map<string, CheckResult>>(new Map());
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Array<{ part: number; error: AiError }>>([]);
  const [invalid, setInvalid] = useState(0);
  const [rows, setRows] = useState<Map<string, RowStatus>>(new Map());
  const [filter, setFilter] = useState<Verdict | "all">("all");
  const [started, setStarted] = useState(false);

  // Read the current text of every page with a quoted comment.
  useEffect(() => {
    if (!pdfOk || !comments.length) return;
    let cancelled = false;
    void (async () => {
      const cache = new Map<number, string[] | null>();
      const out: CheckItem[] = [];
      for (const c of comments) {
        if (!cache.has(c.page)) cache.set(c.page, await pageLines(c.page));
        if (cancelled) return;
        out.push(buildCheckItem(c, cache.get(c.page) ?? null));
      }
      if (!cancelled) setItems(out);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const batches = useMemo(
    () => (items && provider ? batchCheckItems(items, provider.maxInputChars) : []),
    [items, provider?.id, provider?.maxInputChars],
  );

  const ready = providerReady(provider);
  const writable = notesWritable();

  const start = () => {
    if (!ready || !items || !batches.length) return;
    const p = provider;
    setStarted(true);
    setResults(new Map());
    setFailedIds(new Set());
    setErrors([]);
    setInvalid(0);
    setRows(new Map());
    setFilter("all");
    void ai.run(async (c) => {
      for (let i = 0; i < batches.length; i++) {
        const b = batches[i];
        if (batches.length > 1) c.setProgress(t("ai.check.part", "Part {i} of {n}…", { i: i + 1, n: batches.length }));
        try {
          const prompt = checkPrompt(b.texts);
          const res = await chat({
            provider: p,
            system: prompt.system,
            messages: [{ role: "user", content: prompt.user }],
            effort: "medium",
            json: { name: "check_results", schema: CHECK_SCHEMA },
            signal: c.signal,
          });
          c.addUsage(res.usage ? { model: res.model, ...res.usage } : null);
          const parsed = parseJsonLoose(res.text);
          if (parsed === null) throw new AiError("badResponse", res.stop === "max_tokens" ? "the answer was cut off" : "no JSON in the answer");
          const r = parseCheckResults(
            parsed,
            b.items.map((x) => x.id),
          );
          setResults((m) => {
            const n = new Map(m);
            for (const x of r.results) n.set(x.id, x);
            return n;
          });
          if (r.invalid) setInvalid((n) => n + r.invalid);
        } catch (e) {
          if (isAbort(e)) throw e;
          const err = e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
          setErrors((l) => [...l, { part: i + 1, error: err }]);
          setFailedIds((s) => new Set([...s, ...b.items.map((x) => x.id)]));
          if (isFatalAiErrorKind(err.kind)) return;
        }
      }
    });
  };

  const setRow = (id: string, st: RowStatus) => setRows((m) => new Map(m).set(id, st));

  const addOne = (it: CheckItem, r: CheckResult): boolean => {
    if (!notesWritable()) {
      setRow(it.id, { kind: "error", message: t("ai.check.readOnly", "Notes are read-only in this tab.") });
      return false;
    }
    const plan = planVerdictInsertion(currentNoteText(it.page), it, verdictLine(verdictLabel(r.verdict), r.reason));
    if (!plan) {
      setRow(it.id, { kind: "error", message: t("ai.check.notFoundInNote", "This comment was changed or moved in the note; add the verdict by hand.") });
      return false;
    }
    if (!insertInNote(it.page, plan.offset, plan.insert)) {
      setRow(it.id, { kind: "error", message: t("ai.check.addFailed", "Could not add to the note.") });
      return false;
    }
    setRow(it.id, { kind: "added" });
    return true;
  };

  // ---------------------------------------------------------------------------

  if (!doc.value || !pdfOk || !comments.length) {
    const msg = !doc.value
      ? t("ai.check.noDocument", "Open a document first.")
      : !pdfOk
        ? t("ai.check.noPdfText", "The PDF text is not available in this window. Run this from the window that shows the PDF.")
        : t("ai.check.noComments", "There are no comments with quotes to check.");
    return (
      <>
        <div class="dlg-body">
          <p data-testid="ai-check-unavailable">{msg}</p>
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" onClick={props.close}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    );
  }

  const checked = items ? items.filter((it) => results.has(it.id) || failedIds.has(it.id)) : [];
  const counts = new Map<Verdict, number>();
  for (const r of results.values()) counts.set(r.verdict, (counts.get(r.verdict) ?? 0) + 1);
  const visible = checked.filter((it) => filter === "all" || results.get(it.id)?.verdict === filter);
  const addable = visible.filter((it) => {
    const r = results.get(it.id);
    return r && !r.missing && rows.get(it.id)?.kind !== "added";
  });
  const notFound = items ? items.filter((it) => !it.found && it.quote.trim()).length : 0;
  const preview = batches[0] ? `${CHECK_SYSTEM}\n\n---\n\n${checkUserMessage(batches[0].texts)}` : "";

  const addAll = () => {
    let n = 0;
    for (const it of addable) if (addOne(it, results.get(it.id)!)) n++;
    if (n) showStatus(t("ai.check.addedN", "Added {n} verdicts to the notes.", { n }));
  };

  return (
    <>
      <div class="dlg-body" data-testid="ai-check">
        <p>
          {t(
            "ai.check.intro",
            "Checks, comment by comment, whether this edition of the PDF addresses the review comments, for example after importing a review written on an earlier edition. Only the quotes, the comments and the text around them are sent.",
          )}
        </p>
        <p class="dlg-note" data-testid="ai-check-count">
          {items
            ? t("ai.check.count", "{n} comments with quotes · {notFound} quotes not found unchanged on their page", { n: items.length, notFound })
            : t("ai.check.reading", "Reading the PDF text…")}
        </p>
        <NeedsProvider provider={provider} />
        <div class="ai-toolbar">
          <ProviderSelect disabled={ai.state.running} />
        </div>
        <RunningLine state={ai.state} cancel={ai.cancel} />
        {ai.state.error && <AiErrorView error={ai.state.error} provider={provider} />}
        {errors.map((e) => (
          <div key={e.part}>
            {batches.length > 1 && <p class="ai-note">{t("ai.check.partFailed", "Part {i} failed:", { i: e.part })}</p>}
            <AiErrorView error={e.error} provider={provider} />
          </div>
        ))}
        {invalid > 0 && (
          <p class="ai-note" data-testid="ai-check-invalid">
            {t("ai.check.invalid", "{n} results from the model were ignored because they did not match a comment.", { n: invalid })}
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
            {!writable && <p class="ai-note">{t("ai.check.readOnly", "Notes are read-only in this tab.")}</p>}
            <ul class="ai-list" data-testid="ai-check-results" aria-label={t("ai.check.results", "Results")}>
              {visible.map((it) => {
                const r = results.get(it.id);
                const st = rows.get(it.id);
                const where = it.foundLines ?? it.lines;
                return (
                  <li key={it.id} class={st?.kind === "added" ? "ai-item ai-item--done" : "ai-item"} data-testid="ai-check-item" data-verdict={r?.verdict ?? "failed"}>
                    <div class="ai-item__head">
                      <span class="ai-item__where">{where ? `${it.page}p l${rangeStr(where)}` : `${it.page}p`}</span>
                      {r ? <span class={BADGE[r.verdict]}>{verdictLabel(r.verdict)}</span> : <span class="ai-badge">{t("ai.check.notChecked", "Not checked")}</span>}
                      {!it.found && it.quote.trim() && <span class="ai-badge">{t("ai.check.quoteChanged", "Quote changed")}</span>}
                    </div>
                    {it.quote.trim() && <div class="ai-item__quote">“{excerpt(it.quote)}”</div>}
                    {it.body.trim() && <div class="ai-item__text">{excerpt(it.body, 240)}</div>}
                    {r && r.missing && <div class="ai-item__reason ai-note">{t("ai.check.missing", "The model returned no result for this comment.")}</div>}
                    {r && !r.missing && r.reason && <div class="ai-item__reason">{r.reason}</div>}
                    {r && r.evidence && <div class="ai-item__evidence">“{excerpt(r.evidence, 240)}”</div>}
                    <div class="ai-item__actions">
                      {r && !r.missing && st?.kind !== "added" && (
                        <button type="button" class="btn btn--sm" data-testid="ai-check-add" disabled={!writable || ai.state.running} onClick={() => addOne(it, r)}>
                          {t("ai.check.add", "Add to note")}
                        </button>
                      )}
                      {st?.kind === "added" && <span class="ai-ok">{t("ai.check.added", "Added")}</span>}
                      <button type="button" class="btn btn--link" onClick={() => void goToPage(it.page)}>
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
        <UsageLine usage={ai.state.usage} />
        {ready && preview && <SentPreview provider={provider} text={preview} />}
      </div>
      <div class="dlg-actions">
        {addable.length > 0 && (
          <button type="button" class="btn" data-testid="ai-check-add-all" disabled={!writable || ai.state.running} onClick={addAll}>
            {t("ai.check.addAll", "Add all ({n})", { n: addable.length })}
          </button>
        )}
        <button type="button" class="btn" onClick={props.close}>
          {t("common.close", "Close")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-check-run" disabled={!ready || !items || ai.state.running} onClick={start}>
          {started
            ? t("ai.check.runAgain", "Check again")
            : comments.length === 1
              ? t("ai.check.runOne", "Check 1 comment")
              : t("ai.check.run", "Check {n} comments", { n: comments.length })}
        </button>
      </div>
    </>
  );
}
