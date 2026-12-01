// A4 dialog: "Suggest review comments" (docs/LLM.md A.4). Sends the line-numbered text of the chosen pages, chunk by
// chunk, and lists suggestions (page, lines, quote, comment). Each one is added to the notes only on a click, as a
// quote block + comment exactly like a quote the user inserted. Quotes not found on their page are dropped.
import { useEffect, useState } from "preact/hooks";
import { currentPage, doc, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { goToPage } from "../notes/controller";
import { AiError, chat, isAbort } from "./client";
import { allPageLines, appendToNote, notesWritable, numPages, pageLines, pdfTextAvailable } from "./docText";
import { chunkPages, parseJsonLoose } from "./tasks";
import { isFatalAiErrorKind } from "./check";
import {
  ASPECTS,
  DEFAULT_ASPECTS,
  chunkPageNumbers,
  draftChunkBudget,
  draftPrompt,
  draftSchema,
  mergeSuggestions,
  normalizeAspects,
  pageRange,
  suggestionBlock,
  validateSuggestions,
  type Aspect,
  type Suggestion,
} from "./draft";
import { providerReady, rangeStr } from "./CheckDialog";
import { AiErrorView, NeedsProvider, ProviderSelect, RunningLine, SentPreview, UsageLine, currentProvider, useAiRun } from "./ui";

/** Menu enabling: a document is open and its PDF text is readable in this window. */
export function draftAvailable(): boolean {
  return !!doc.value && pdfTextAvailable();
}

export function openDraftDialog(): Promise<null> {
  return openDialog<null>(t("ai.draft.title", "Suggest review comments"), (close) => <DraftBody close={() => close(null)} />, { wide: true });
}

export function aspectLabel(a: Aspect): string {
  switch (a) {
    case "typo":
      return t("ai.draft.aspect.typo", "Typos & grammar");
    case "consistency":
      return t("ai.draft.aspect.consistency", "Numbers & consistency");
    case "terminology":
      return t("ai.draft.aspect.terminology", "Terminology");
    case "clarity":
      return t("ai.draft.aspect.clarity", "Clarity");
  }
}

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
type RowStatus = "added" | "dismissed";

function DraftBody(props: { close: () => void }) {
  const provider = currentProvider();
  const ai = useAiRun();
  const pdfOk = pdfTextAvailable();
  const total = numPages();
  const [rangeKind, setRangeKind] = useState<RangeKind>(lastRange);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(Math.max(1, total));
  const [aspects, setAspects] = useState<Aspect[]>(lastAspects);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [edits, setEdits] = useState<Map<string, string>>(new Map());
  const [rows, setRows] = useState<Map<string, RowStatus>>(new Map());
  const [rowError, setRowError] = useState<Map<string, string>>(new Map());
  const [dropped, setDropped] = useState(0);
  const [invalid, setInvalid] = useState(0);
  const [errors, setErrors] = useState<Array<{ part: number; error: AiError }>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  const [started, setStarted] = useState(false);

  const ready = providerReady(provider);
  const writable = notesWritable();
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

  const start = () => {
    if (!ready || !pages.length || !aspects.length) return;
    const p = provider;
    const sel = normalizeAspects(aspects);
    const pageList = pages;
    const whole = rangeKind === "all";
    setStarted(true);
    setSuggestions([]);
    setEdits(new Map());
    setRows(new Map());
    setRowError(new Map());
    setDropped(0);
    setInvalid(0);
    setErrors([]);
    setNotice(null);
    void ai.run(async (c) => {
      // 1. Page text (§4.4 lines).
      let read: { page: number; lines: string[] }[];
      if (whole) {
        const all = await allPageLines((n, of) => c.setProgress(t("ai.draft.reading", "Reading page {n} of {total}…", { n, total: of })), c.signal);
        if (!all) {
          if (c.signal.aborted) throw new AiError("aborted", "Cancelled");
          setNotice(t("ai.draft.docChanged", "The document changed while reading it."));
          return;
        }
        read = all;
      } else {
        read = [];
        for (let i = 0; i < pageList.length; i++) {
          if (c.signal.aborted) throw new AiError("aborted", "Cancelled");
          c.setProgress(t("ai.draft.reading", "Reading page {n} of {total}…", { n: i + 1, total: pageList.length }));
          read.push({ page: pageList[i], lines: (await pageLines(pageList[i])) ?? [] });
        }
      }
      const withText = read.filter((x) => x.lines.some((l) => l.trim()));
      if (!withText.length) {
        setNotice(t("ai.draft.noText", "These pages have no text to check (scanned pages have no text layer)."));
        return;
      }
      const byPage = new Map(withText.map((x) => [x.page, x.lines] as const));
      const chunks = chunkPages(withText, draftChunkBudget(p.maxInputChars, sel));
      // 2. One request per chunk; results are kept when a later chunk fails.
      for (let i = 0; i < chunks.length; i++) {
        if (chunks.length > 1) c.setProgress(t("ai.draft.part", "Part {i} of {n}…", { i: i + 1, n: chunks.length }));
        const prompt = draftPrompt(sel, chunks[i], i + 1, chunks.length);
        if (i === 0) setPreview(`${prompt.system}\n\n---\n\n${prompt.user}`);
        try {
          const res = await chat({
            provider: p,
            system: prompt.system,
            messages: [{ role: "user", content: prompt.user }],
            effort: "high",
            json: { name: "review_suggestions", schema: draftSchema(sel) },
            signal: c.signal,
          });
          c.addUsage(res.usage ? { model: res.model, ...res.usage } : null);
          const parsed = parseJsonLoose(res.text);
          if (parsed === null) throw new AiError("badResponse", res.stop === "max_tokens" ? "the answer was cut off" : "no JSON in the answer");
          const chunkPagesMap = new Map<number, string[]>();
          for (const n of chunkPageNumbers(chunks[i])) {
            const l = byPage.get(n);
            if (l) chunkPagesMap.set(n, l);
          }
          const v = validateSuggestions(parsed, chunkPagesMap, sel);
          setSuggestions((list) => mergeSuggestions(list, v.suggestions));
          if (v.dropped) setDropped((n) => n + v.dropped);
          if (v.invalid) setInvalid((n) => n + v.invalid);
        } catch (e) {
          if (isAbort(e)) throw e;
          const err = e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
          setErrors((l) => [...l, { part: i + 1, error: err }]);
          if (isFatalAiErrorKind(err.kind)) return;
        }
      }
    });
  };

  const commentOf = (s: Suggestion) => edits.get(s.key) ?? s.comment;

  const addOne = (s: Suggestion): boolean => {
    const comment = commentOf(s).trim();
    if (!comment) return false;
    if (!notesWritable() || !appendToNote(s.page, suggestionBlock(s, comment))) {
      setRowError((m) => new Map(m).set(s.key, t("ai.draft.readOnly", "Notes are read-only in this tab.")));
      return false;
    }
    setRows((m) => new Map(m).set(s.key, "added"));
    return true;
  };

  // ---------------------------------------------------------------------------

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

  const visible = suggestions.filter((s) => rows.get(s.key) !== "dismissed");
  const addable = visible.filter((s) => rows.get(s.key) !== "added" && commentOf(s).trim());
  const busy = ai.state.running;

  const addAll = () => {
    let n = 0;
    for (const s of addable) if (addOne(s)) n++;
    if (n) showStatus(t("ai.draft.addedN", "Added {n} comments to the notes.", { n }));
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
        <fieldset class="ai-fieldset" disabled={busy}>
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
        <fieldset class="ai-fieldset" disabled={busy}>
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
        <NeedsProvider provider={provider} />
        <div class="ai-toolbar">
          <ProviderSelect disabled={busy} />
        </div>
        <RunningLine state={ai.state} cancel={ai.cancel} />
        {ai.state.error && <AiErrorView error={ai.state.error} provider={provider} />}
        {errors.map((e) => (
          <div key={e.part}>
            <p class="ai-note">{t("ai.draft.partFailed", "Part {i} failed:", { i: e.part })}</p>
            <AiErrorView error={e.error} provider={provider} />
          </div>
        ))}
        {notice && <p class="ai-note">{notice}</p>}
        {dropped > 0 && (
          <p class="ai-note" data-testid="ai-draft-dropped">
            {t("ai.draft.dropped", "{n} suggestions were dropped because their quote was not found on the page.", { n: dropped })}
          </p>
        )}
        {invalid > 0 && (
          <p class="ai-note">{t("ai.draft.invalid", "{n} suggestions were ignored because they were incomplete or outside the chosen pages.", { n: invalid })}</p>
        )}
        {started && !busy && !ai.state.error && !errors.length && !notice && suggestions.length === 0 && (
          <p class="ai-note" data-testid="ai-draft-none">{t("ai.draft.none", "No suggestions.")}</p>
        )}
        {visible.length > 0 && (
          <>
            {!writable && <p class="ai-note">{t("ai.draft.readOnly", "Notes are read-only in this tab.")}</p>}
            <ul class="ai-list" data-testid="ai-draft-results" aria-label={t("ai.draft.results", "Suggestions")}>
              {visible.map((s) => {
                const added = rows.get(s.key) === "added";
                const err = rowError.get(s.key);
                return (
                  <li key={s.key} class={added ? "ai-item ai-item--done" : "ai-item"} data-testid="ai-draft-item">
                    <div class="ai-item__head">
                      <span class="ai-item__where">{`${s.page}p l${rangeStr(s.lines)}`}</span>
                      <span class="ai-badge">{aspectLabel(s.aspect)}</span>
                      <button type="button" class="btn btn--link" onClick={() => void goToPage(s.page)}>
                        {t("ai.draft.goToPage", "Go to page {page}", { page: s.page })}
                      </button>
                    </div>
                    <div class="ai-item__quote">“{s.quote.replace(/\s*\n\s*/g, " ")}”</div>
                    {added ? (
                      <div class="ai-item__text">{commentOf(s)}</div>
                    ) : (
                      <textarea
                        class="ai-text ai-text--sm"
                        rows={2}
                        aria-label={t("ai.draft.comment", "Comment")}
                        value={commentOf(s)}
                        onInput={(e) => {
                          const v = (e.currentTarget as HTMLTextAreaElement).value;
                          setEdits((m) => new Map(m).set(s.key, v));
                        }}
                      />
                    )}
                    <div class="ai-item__actions">
                      {added ? (
                        <span class="ai-ok">{t("ai.draft.added", "Added")}</span>
                      ) : (
                        <>
                          <button type="button" class="btn btn--sm" data-testid="ai-draft-add" disabled={!writable || !commentOf(s).trim()} onClick={() => addOne(s)}>
                            {t("ai.draft.add", "Add to notes")}
                          </button>
                          <button type="button" class="btn btn--sm" data-testid="ai-draft-dismiss" onClick={() => setRows((m) => new Map(m).set(s.key, "dismissed"))}>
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
        <UsageLine usage={ai.state.usage} />
        {ready && preview && <SentPreview provider={provider} text={preview} />}
      </div>
      <div class="dlg-actions">
        {addable.length > 0 && (
          <button type="button" class="btn" data-testid="ai-draft-add-all" disabled={!writable} onClick={addAll}>
            {t("ai.draft.addAll", "Add all ({n})", { n: addable.length })}
          </button>
        )}
        <button type="button" class="btn" onClick={props.close}>
          {t("common.close", "Close")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="ai-draft-run" disabled={!ready || busy || !pages.length || !aspects.length} onClick={start}>
          {started ? t("ai.draft.runAgain", "Suggest again") : t("ai.draft.run", "Suggest comments")}
        </button>
      </div>
    </>
  );
}
