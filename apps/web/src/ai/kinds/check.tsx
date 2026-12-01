// "Check comments against this PDF" (docs/LLM.md A.4): the options window queues a "check" job; the runner asks the
// model, batch by batch, whether the current text addresses each quoted comment. Verdicts reach the notes only via
// the job's "add" / "addAll" actions (one line after the comment).
import { useEffect, useMemo, useState } from "preact/hooks";
import { currentPage, doc, notes } from "../../app/state";
import { t } from "../../app/i18n";
import { openDialog } from "../../notes/dialog";
import { getEditor } from "../../notes/controller";
import { AiError, chat, isAbort } from "../client";
import { allPageLines, insertInNote, notesWritable, pageLines, pdfTextAvailable } from "../docText";
import { findQuoteInPages } from "../draft";
import { parseJsonLoose } from "../tasks";
import {
  CHECK_SCHEMA,
  CHECK_SYSTEM,
  batchCheckItems,
  buildCheckItem,
  buildMovedCheckItem,
  checkPrompt,
  checkUserMessage,
  collectQuotedComments,
  isFatalAiErrorKind,
  parseCheckResults,
  planVerdictInsertion,
  verdictLine,
  type CheckItem,
  type CheckResult,
} from "../check";
import { registerJobKind, enqueue, type JobKindDef } from "../jobs";
import { NeedsProvider, ProviderSelect, SentPreview, useProviderChoice } from "../ui";
import { verdictLabel } from "./shared";
import type { CheckData, CheckRowStatus } from "./checkView";

/** The note text as the editor has it (the shown page) or as stored. */
function currentNoteText(page: number): string {
  const ed = getEditor();
  return ed && currentPage.peek().page === page ? ed.getValue() : (notes.peek().get(page) ?? "");
}

function addOne(it: CheckItem, r: CheckResult): CheckRowStatus {
  if (!notesWritable()) return { kind: "error", message: t("ai.check.readOnly", "Notes are read-only in this tab.") };
  const plan = planVerdictInsertion(currentNoteText(it.page), it, verdictLine(verdictLabel(r.verdict), r.reason));
  if (!plan) return { kind: "error", message: t("ai.check.notFoundInNote", "This comment was changed or moved in the note; add the verdict by hand.") };
  if (!insertInNote(it.page, plan.offset, plan.insert)) return { kind: "error", message: t("ai.check.addFailed", "Could not add to the note.") };
  return { kind: "added" };
}

const checkKind: JobKindDef<CheckData> = {
  kind: "check",
  async run(ctl) {
    const items = ctl.data().items;
    const p = ctl.provider;
    const batches = batchCheckItems(items, p.maxInputChars);
    ctl.patchData((d) => ({ ...d, parts: batches.length }));
    if (batches[0]) ctl.setSent(`${CHECK_SYSTEM}\n\n---\n\n${checkUserMessage(batches[0].texts)}`);
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i];
      if (batches.length > 1) ctl.setProgress(t("ai.check.part", "Part {i} of {n}…", { i: i + 1, n: batches.length }));
      try {
        const prompt = checkPrompt(b.texts);
        const res = await chat({
          provider: p,
          system: prompt.system,
          messages: [{ role: "user", content: prompt.user }],
          effort: "medium",
          json: { name: "check_results", schema: CHECK_SCHEMA },
          signal: ctl.signal,
          onThinking: ctl.setThinking,
        });
        ctl.addUsage(res.usage ? { model: res.model, ...res.usage } : null);
        const parsed = parseJsonLoose(res.text);
        if (parsed === null) throw new AiError("badResponse", res.stop === "max_tokens" ? "the answer was cut off" : "no JSON in the answer");
        const r = parseCheckResults(
          parsed,
          b.items.map((x) => x.id),
        );
        ctl.patchData((d) => {
          const results = { ...d.results };
          for (const x of r.results) results[x.id] = x;
          return { ...d, results, invalid: d.invalid + r.invalid };
        });
      } catch (e) {
        if (isAbort(e)) throw e;
        const err = e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
        ctl.patchData((d) => ({
          ...d,
          partErrors: [...d.partErrors, { part: i + 1, error: { kind: err.kind, message: err.message } }],
          failedIds: [...d.failedIds, ...b.items.map((x) => x.id)],
        }));
        // Partial results stay in the job data; a fatal error (key, quota, network…) ends the job as an error.
        if (isFatalAiErrorKind(err.kind)) throw err;
      }
    }
  },
  reset: (d) => ({ ...d, results: {}, failedIds: [], partErrors: [], invalid: 0, rows: {} }),
  act(ctx, name, args) {
    const d = ctx.job.data;
    const ids: string[] = name === "add" ? [(args as { id: string }).id] : name === "addAll" ? ((args as { ids: string[] }).ids ?? []) : [];
    if (!ids.length) return;
    const rows: Record<string, CheckRowStatus> = {};
    let n = 0;
    for (const id of ids) {
      const it = d.items.find((x) => x.id === id);
      const r = d.results[id];
      if (!it || !r || r.missing || d.rows[id]?.kind === "added") continue;
      rows[id] = addOne(it, r);
      if (rows[id].kind === "added") n++;
    }
    ctx.patchData((x) => ({ ...x, rows: { ...x.rows, ...rows } }));
    if (name === "addAll" && n) ctx.setNote({ kind: "info", text: t("ai.check.addedN", "Added {n} verdicts to the notes.", { n }) });
  },
};
registerJobKind(checkKind);

export function openCheckDialog(): Promise<null> {
  return openDialog<null>(t("ai.check.title", "Check comments against this PDF"), (close) => <CheckBody close={() => close(null)} />, { medium: true });
}

function CheckBody(props: { close: () => void }) {
  const [provider, setProvider] = useProviderChoice("check");
  const pdfOk = pdfTextAvailable();
  // Snapshot of the comments when the window opens; insertion re-locates each comment in the live note.
  const comments = useMemo(() => collectQuotedComments(notes.peek()), []);
  const [items, setItems] = useState<CheckItem[] | null>(null);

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
      // Quotes not on their page: look on the other pages (an edition may have moved them) and check there.
      if (out.some((it) => !it.found && it.quote.trim())) {
        const all = (await allPageLines()) ?? [];
        if (cancelled) return;
        for (let i = 0; i < out.length; i++) {
          const it = out[i];
          if (it.found || !it.quote.trim()) continue;
          const others = all.filter((p) => p.page !== it.page);
          const hit = findQuoteInPages(others, it.quote, it.page);
          const lines = hit && others.find((p) => p.page === hit.page)?.lines;
          if (hit && lines) out[i] = buildMovedCheckItem(comments[i], hit.page, lines, hit.lines);
        }
      }
      if (!cancelled) setItems(out);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const batches = useMemo(() => (items && provider ? batchCheckItems(items, provider.maxInputChars) : []), [items, provider?.id, provider?.maxInputChars]);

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

  const notFound = items ? items.filter((it) => !it.found && it.quote.trim()).length : 0;
  const moved = items ? items.filter((it) => it.foundPage !== null).length : 0;
  const preview = batches[0] ? `${CHECK_SYSTEM}\n\n---\n\n${checkUserMessage(batches[0].texts)}` : "";
  const run = () => {
    if (!provider || !items || !batches.length) return;
    enqueue<CheckData>({
      kind: "check",
      title: t("ai.check.jobTitle", "Check comments against this PDF"),
      subtitle: t("ai.check.jobSubtitle", "{n} comments", { n: items.length }),
      page: null,
      provider,
      data: { items, parts: batches.length, results: {}, failedIds: [], partErrors: [], invalid: 0, rows: {} },
    });
    props.close();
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
            ? moved
              ? t("ai.check.countMoved", "{n} comments with quotes · {moved} found on another page · {notFound} not found anywhere in this PDF", { n: items.length, moved, notFound })
              : t("ai.check.count", "{n} comments with quotes · {notFound} quotes not found unchanged on their page", { n: items.length, notFound })
            : t("ai.check.reading", "Reading the PDF text…")}
        </p>
        <NeedsProvider />
        <div class="ai-toolbar">
          <ProviderSelect kind="check" value={provider} onChange={setProvider} />
        </div>
        {provider && preview && <SentPreview provider={provider} text={preview} />}
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-check-run" disabled={!provider || !items || !batches.length} onClick={run}>
          {comments.length === 1 ? t("ai.check.runOne", "Check 1 comment") : t("ai.check.run", "Check {n} comments", { n: comments.length })}
        </button>
      </div>
    </>
  );
}
