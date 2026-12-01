// "Suggest review comments" (docs/LLM.md A.4): the options window (or draftPage) queues a "draft" job; the runner
// sends the line-numbered text of the chosen pages chunk by chunk and keeps the validated suggestions in the job.
// A suggestion reaches the notes only via the job's "add" / "addAll" actions (quote block + comment).
import { useEffect, useState } from "preact/hooks";
import { currentPage, doc, notes } from "../../app/state";
import { t } from "../../app/i18n";
import { openDialog } from "../../notes/dialog";
import { AiError, chat, isAbort } from "../client";
import { allPageLines, appendToNote, insertInNote, notesWritable, numPages, pageLines, pdfTextAvailable } from "../docText";
import { getEditor } from "../../notes/controller";
import { chunkPages, commentAt, parseJsonLoose } from "../tasks";
import { isFatalAiErrorKind } from "../check";
import {
  ASPECTS,
  DEFAULT_ASPECTS,
  chunkPageNumbers,
  draftChunkBudget,
  draftPrompt,
  draftSchema,
  findQuoteInPages,
  mergeSuggestions,
  placeSuggestion,
  normalizeAspects,
  pageRange,
  suggestionBlock,
  validateSuggestions,
  type Aspect,
  type Suggestion,
  type UnplacedSuggestion,
} from "../draft";
import { enqueue, registerJobKind, type JobKindDef } from "../jobs";
import { chooseProvider, NeedsProvider, ProviderSelect, SentPreview, useProviderChoice } from "../ui";
import { aspectLabel } from "./shared";
import type { DraftData } from "./draftView";

function aspectHint(a: Aspect): string {
  switch (a) {
    case "typo":
      return t("ai.draft.aspectHint.typo", "Spelling, grammar, punctuation");
    case "consistency":
      return t("ai.draft.aspectHint.consistency", "Numbers, units, references to figures, tables and sections that don't match");
    case "terminology":
      return t("ai.draft.aspectHint.terminology", "The same thing named differently");
    case "clarity":
      return t("ai.draft.aspectHint.clarity", "Ambiguous or unsupported claims");
  }
}

/** Options kept while the app runs. */
let lastAspects: Aspect[] = [...DEFAULT_ASPECTS];
let lastRange: RangeKind = "all";
type RangeKind = "all" | "current" | "range";

const jobTitle = () => t("ai.draft.jobTitle", "Suggest review comments");
const pagesSubtitle = (pages: number[], whole: boolean) =>
  whole
    ? t("ai.draft.subtitle.all", "All pages ({n})", { n: pages.length })
    : pages.length === 1
      ? t("ai.draft.subtitle.page", "Page {page}", { page: pages[0] })
      : t("ai.draft.subtitle.pages", "Pages {from}–{to}", { from: pages[0], to: pages[pages.length - 1] });

const draftKind: JobKindDef<DraftData> = {
  kind: "draft",
  async run(ctl) {
    const { pages, whole } = ctl.data();
    const p = ctl.provider;
    const sel = normalizeAspects(ctl.data().aspects);
    const setNotice = (notice: string) => ctl.patchData((d) => ({ ...d, notice }));
    // 1. Page text (§4.4 lines).
    let read: { page: number; lines: string[] }[];
    if (whole) {
      const all = await allPageLines((n, of) => ctl.setProgress(t("ai.draft.reading", "Reading page {n} of {total}…", { n, total: of })), ctl.signal);
      if (!all) {
        if (ctl.signal.aborted) throw new AiError("aborted", "Cancelled");
        setNotice(t("ai.draft.docChanged", "The document changed while reading it."));
        return;
      }
      read = all;
    } else {
      read = [];
      for (let i = 0; i < pages.length; i++) {
        if (ctl.signal.aborted) throw new AiError("aborted", "Cancelled");
        ctl.setProgress(t("ai.draft.reading", "Reading page {n} of {total}…", { n: i + 1, total: pages.length }));
        read.push({ page: pages[i], lines: (await pageLines(pages[i])) ?? [] });
      }
    }
    const withText = read.filter((x) => x.lines.some((l) => l.trim()));
    if (!withText.length) {
      setNotice(t("ai.draft.noText", "These pages have no text to check (scanned pages have no text layer)."));
      return;
    }
    const byPage = new Map(withText.map((x) => [x.page, x.lines] as const));
    // Quotes not on the page the model named: look on the pages read, then (once) on every other page.
    let everyPage: { page: number; lines: string[] }[] | null = whole ? withText : null;
    const locate = async (u: UnplacedSuggestion) => {
      const hit = findQuoteInPages(withText, u.quote, u.page);
      if (hit || whole) return hit;
      everyPage ??= (await allPageLines(undefined, ctl.signal)) ?? withText;
      return findQuoteInPages(everyPage, u.quote, u.page);
    };
    const chunks = chunkPages(withText, draftChunkBudget(p.maxInputChars, sel));
    // 2. One request per chunk; results are kept when a later chunk fails.
    for (let i = 0; i < chunks.length; i++) {
      if (chunks.length > 1) ctl.setProgress(t("ai.draft.part", "Part {i} of {n}…", { i: i + 1, n: chunks.length }));
      else ctl.setProgress(null);
      const prompt = draftPrompt(sel, chunks[i], i + 1, chunks.length);
      if (i === 0) ctl.setSent(`${prompt.system}\n\n---\n\n${prompt.user}`);
      try {
        const res = await chat({
          provider: p,
          system: prompt.system,
          messages: [{ role: "user", content: prompt.user }],
          effort: "high",
          json: { name: "review_suggestions", schema: draftSchema(sel) },
          signal: ctl.signal,
          onThinking: ctl.setThinking,
        });
        ctl.addUsage(res.usage ? { model: res.model, ...res.usage } : null);
        const parsed = parseJsonLoose(res.text);
        if (parsed === null) throw new AiError("badResponse", res.stop === "max_tokens" ? "the answer was cut off" : "no JSON in the answer");
        const chunkPagesMap = new Map<number, string[]>();
        for (const n of chunkPageNumbers(chunks[i])) {
          const l = byPage.get(n);
          if (l) chunkPagesMap.set(n, l);
        }
        const v = validateSuggestions(parsed, chunkPagesMap, sel);
        const moved: Suggestion[] = [];
        const nowhere: UnplacedSuggestion[] = [];
        for (const u of v.unplaced) {
          const hit = await locate(u);
          if (hit) moved.push(placeSuggestion(u, hit));
          else nowhere.push(u);
        }
        ctl.patchData((d) => {
          const known = new Set((d.unplaced ?? []).map((u) => u.key));
          return {
            ...d,
            suggestions: mergeSuggestions(d.suggestions, [...v.suggestions, ...moved]),
            unplaced: [...(d.unplaced ?? []), ...nowhere.filter((u) => !known.has(u.key))],
            dropped: d.dropped + nowhere.length,
            invalid: d.invalid + v.invalid,
          };
        });
      } catch (e) {
        if (isAbort(e)) throw e;
        const err = e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
        ctl.patchData((d) => ({ ...d, partErrors: [...d.partErrors, { part: i + 1, total: chunks.length, error: { kind: err.kind, message: err.message } }] }));
        if (isFatalAiErrorKind(err.kind)) throw err;
      }
    }
  },
  reset: (d) => ({ ...d, suggestions: [], unplaced: [], dropped: 0, invalid: 0, partErrors: [], notice: null, rows: {}, rowErrors: {} }),
  act(ctx, name, args) {
    const d = ctx.job.data;
    if (name === "addUnplaced") {
      // A quote found on no page: added as a page comment (text before the first quote) with the model's quote.
      const a = args as { key: string; comment?: string };
      const u = (d.unplaced ?? []).find((x) => x.key === a.key);
      const comment = (a.comment ?? u?.comment ?? "").trim();
      if (!u || !comment || d.rows[u.key]) return;
      const page = u.page !== null && u.page >= 1 && u.page <= numPages() ? u.page : currentPage.peek().page;
      if (!notesWritable() || !addPageComment(page, `“${u.quote.replace(/\s+/g, " ").trim()}”${NL}${comment}`)) {
        ctx.patchData((x) => ({ ...x, rowErrors: { ...x.rowErrors, [u.key]: t("ai.draft.readOnly", "Notes are read-only in this tab.") } }));
        return;
      }
      ctx.patchData((x) => ({ ...x, rows: { ...x.rows, [u.key]: "added" } }));
      ctx.setNote({ kind: "info", text: t("ai.draft.addedPageComment", "Added as a page comment on page {page}.", { page }) });
      return;
    }
    const items: Array<{ key: string; comment?: string }> =
      name === "add" ? [args as { key: string; comment?: string }] : name === "addAll" ? ((args as { items: Array<{ key: string; comment?: string }> }).items ?? []) : [];
    if (name === "dismiss") {
      const key = (args as { key: string }).key;
      ctx.patchData((x) => ({ ...x, rows: { ...x.rows, [key]: "dismissed" } }));
      return;
    }
    const rows: DraftData["rows"] = {};
    const rowErrors = { ...d.rowErrors };
    let n = 0;
    for (const it of items) {
      const s = d.suggestions.find((x) => x.key === it.key);
      const comment = (it.comment ?? s?.comment ?? "").trim();
      if (!s || !comment || d.rows[s.key]) continue;
      if (!notesWritable() || !appendToNote(s.page, suggestionBlock(s, comment))) {
        rowErrors[s.key] = t("ai.draft.readOnly", "Notes are read-only in this tab.");
        continue;
      }
      delete rowErrors[s.key];
      rows[s.key] = "added";
      n++;
    }
    ctx.patchData((x) => ({ ...x, rows: { ...x.rows, ...rows }, rowErrors }));
    if (name === "addAll" && n) ctx.setNote({ kind: "info", text: t("ai.draft.addedN", "Added {n} comments to the notes.", { n }) });
  },
};
registerJobKind(draftKind);

/** Suggest comments for one page with the last used aspects: queued right away. */
export async function draftPage(page: number): Promise<void> {
  if (!doc.value || !pdfTextAvailable()) return;
  const provider = await chooseProvider("draft", jobTitle());
  if (!provider) return;
  const aspects = lastAspects.length ? normalizeAspects(lastAspects) : [...DEFAULT_ASPECTS];
  enqueue<DraftData>({
    kind: "draft",
    title: jobTitle(),
    subtitle: pagesSubtitle([page], false),
    page,
    provider,
    data: emptyData([page], false, aspects),
  });
}

function emptyData(pages: number[], whole: boolean, aspects: Aspect[]): DraftData {
  return { pages, whole, aspects, suggestions: [], unplaced: [], dropped: 0, invalid: 0, partErrors: [], notice: null, rows: {}, rowErrors: {} };
}

/** Add `text` at the end of a page's page comment (the text before its first quote), as its own paragraph. */
function addPageComment(page: number, text: string): boolean {
  const ed = getEditor();
  const note = ed && currentPage.peek().page === page ? ed.getValue() : (notes.peek().get(page) ?? "");
  // The note may start with a quote right away: its page comment is then empty, at offset 0.
  const pc = commentAt(note, 0);
  const at = pc.kind === "page" ? pc.bodyTo : 0;
  const before = note.slice(0, at);
  const sep = before.trim() === "" ? "" : before.endsWith(NL + NL) ? "" : before.endsWith(NL) ? NL : NL + NL;
  const tail = note.slice(at).trim() === "" ? NL : NL + NL;
  return insertInNote(page, at, `${sep}${text}${tail}`);
}

const NL = "\n";

export function openDraftDialog(): Promise<null> {
  return openDialog<null>(t("ai.draft.title", "Suggest review comments"), (close) => <DraftBody close={() => close(null)} />, { medium: true });
}

function DraftBody(props: { close: () => void }) {
  const [provider, setProvider] = useProviderChoice("draft");
  const pdfOk = pdfTextAvailable();
  const total = numPages();
  const [rangeKind, setRangeKind] = useState<RangeKind>(lastRange);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(Math.max(1, total));
  const [aspects, setAspects] = useState<Aspect[]>(lastAspects);
  const [preview, setPreview] = useState("");

  const pages = pageRange(rangeKind, total, currentPage.value.page, from, to);
  const budget = provider ? draftChunkBudget(provider.maxInputChars, aspects) : 0;

  // Preview: the system prompt and the start of the first request (the first page of the range).
  useEffect(() => {
    if (!pdfOk || !provider || !pages.length) return;
    let cancelled = false;
    void (async () => {
      const lines = await pageLines(pages[0]);
      if (cancelled || !lines) return;
      const first = chunkPages([{ page: pages[0], lines }], budget)[0] ?? "";
      const p = draftPrompt(aspects, first, 1, 1);
      setPreview(`${p.system}\n\n---\n\n${p.user}`);
    })();
    return () => {
      cancelled = true;
    };
  }, [pages[0], aspects.join(","), budget, provider?.id]);

  const toggleAspect = (a: Aspect, on: boolean) => {
    const next = on ? normalizeAspects([...aspects, a]) : aspects.filter((x) => x !== a);
    lastAspects = next;
    setAspects(next);
  };
  const chooseRange = (k: RangeKind) => {
    lastRange = k;
    setRangeKind(k);
  };

  if (!doc.value || !pdfOk) {
    return (
      <>
        <div class="dlg-body">
          <p data-testid="ai-draft-unavailable">
            {!doc.value
              ? t("ai.draft.noDocument", "Open a document first.")
              : t("ai.draft.noPdfText", "The PDF text is not available in this window. Run this from the window that shows the PDF.")}
          </p>
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" onClick={props.close}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    );
  }

  const run = () => {
    if (!provider || !pages.length || !aspects.length) return;
    const whole = rangeKind === "all";
    enqueue<DraftData>({
      kind: "draft",
      title: jobTitle(),
      subtitle: pagesSubtitle(pages, whole),
      page: pages.length === 1 ? pages[0] : null,
      provider,
      data: emptyData(pages, whole, normalizeAspects(aspects)),
    });
    props.close();
  };

  return (
    <>
      <div class="dlg-body" data-testid="ai-draft">
        <p>
          {t(
            "ai.draft.intro",
            "Asks the model for a first pass of review comments. The text of the chosen pages is sent; every suggestion is checked against the PDF text, and nothing is added to your notes until you click.",
          )}
        </p>
        <fieldset class="ai-fieldset">
          <legend class="ai-label">{t("ai.draft.pages", "Pages")}</legend>
          <div class="ai-checks">
            <label>
              <input type="radio" name="ai-draft-range" checked={rangeKind === "all"} onChange={() => chooseRange("all")} />
              {t("ai.draft.range.all", "All pages ({n})", { n: total })}
            </label>
            <label>
              <input type="radio" name="ai-draft-range" checked={rangeKind === "current"} onChange={() => chooseRange("current")} />
              {t("ai.draft.range.current", "Current page ({page})", { page: currentPage.value.page })}
            </label>
            <label>
              <input type="radio" name="ai-draft-range" checked={rangeKind === "range"} onChange={() => chooseRange("range")} />
              {t("ai.draft.range.from", "Pages")}
              <input
                type="number"
                class="field field--sm ai-num"
                min={1}
                max={total}
                value={from}
                aria-label={t("ai.draft.range.fromLabel", "First page")}
                onFocus={() => chooseRange("range")}
                onInput={(e) => setFrom(Number((e.currentTarget as HTMLInputElement).value))}
              />
              {t("ai.draft.range.to", "to")}
              <input
                type="number"
                class="field field--sm ai-num"
                min={1}
                max={total}
                value={to}
                aria-label={t("ai.draft.range.toLabel", "Last page")}
                onFocus={() => chooseRange("range")}
                onInput={(e) => setTo(Number((e.currentTarget as HTMLInputElement).value))}
              />
            </label>
          </div>
        </fieldset>
        <fieldset class="ai-fieldset">
          <legend class="ai-label">{t("ai.draft.aspects", "Look for")}</legend>
          <div class="ai-checks">
            {ASPECTS.map((a) => (
              <label key={a} title={aspectHint(a)}>
                <input type="checkbox" checked={aspects.includes(a)} data-aspect={a} onChange={(e) => toggleAspect(a, (e.currentTarget as HTMLInputElement).checked)} />
                {aspectLabel(a)}
              </label>
            ))}
          </div>
        </fieldset>
        <NeedsProvider />
        <div class="ai-toolbar">
          <ProviderSelect kind="draft" value={provider} onChange={setProvider} />
        </div>
        {provider && preview && <SentPreview provider={provider} text={preview} />}
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-draft-run" disabled={!provider || !pages.length || !aspects.length} onClick={run}>
          {t("ai.draft.run", "Suggest comments")}
        </button>
      </div>
    </>
  );
}
