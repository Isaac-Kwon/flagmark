// Rematch results screen (§4.8 steps 2–3, §2.3 iPhone simplified, §11 C3 rematch item).
// Import flow: [Rematch and import] -> line texts of every page (progress) -> rematchNotes -> this
// screen -> applyRematch -> the normal append/replace import (notes/exporting.tsx).
import { useEffect, useState } from "preact/hooks";
import {
  applyRematch,
  pageLineTexts,
  rematchNotes,
  suggestedChoices,
  type LineRange,
  type PageNotes,
  type RematchChoice,
  type RematchItem,
  type RematchLocation,
  type RematchStatus,
} from "@pdf-reviewer/core";
import { doc, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { getPageLines, lineCacheDoc } from "../pdf/lineCache";
import { isPhone } from "../mobile/device";
import "./rematch.css";

const lineStr = (l: LineRange) => (l.end > l.start ? `${l.start}-${l.end}` : `${l.start}`);
const locStr = (l: RematchLocation) => `${l.page}p l${lineStr(l.lines)}`;
const oldStr = (it: RematchItem) => (it.oldLines ? `${it.page}p l${lineStr(it.oldLines)}` : `${it.page}p`);

function excerpt(s: string, max = 60): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

function statusLabel(s: RematchStatus): string {
  switch (s) {
    case "unchanged":
      return t("rematch.status.unchanged", "Unchanged");
    case "moved":
      return t("rematch.status.moved", "Moved");
    case "ambiguous":
      return t("rematch.status.ambiguous", "Several matches");
    case "notFound":
      return t("rematch.status.notFound", "Not found");
  }
}

// ---------------------------------------------------------------------------
// Step 1: line texts of every page of the open PDF (pages need not be rendered, §4.4)

function LinesProgress(props: { sha256: string; numPages: number; done: (v: string[][] | null) => void }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const out: string[][] = [];
      try {
        for (let p = 1; p <= props.numPages; p++) {
          if (cancelled) return;
          if (doc.peek()?.sha256 !== props.sha256) throw new Error("Document changed");
          out.push(pageLineTexts((await getPageLines(p)).pageLines));
          setN(p);
        }
      } catch (err) {
        if (cancelled) return;
        console.error("[rematch] line texts failed", err);
        showStatus(t("rematch.failed", "Could not read the PDF text: {msg}", { msg: String((err as Error)?.message ?? err) }), "error");
        props.done(null);
        return;
      }
      if (!cancelled) props.done(out);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <>
      <div class="dlg-body">
        <p>{t("rematch.progress", "Reading page {n} of {total}…", { n: Math.min(n + 1, props.numPages), total: props.numPages })}</p>
        <progress class="rm-progress" max={props.numPages} value={n} />
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={() => props.done(null)}>
          {t("common.cancel", "Cancel")}
        </button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 3: results

/** Per-row decision: moved -> checked or not; ambiguous -> index of the chosen candidate (-1 = keep). */
interface RowState {
  checked: boolean;
  candidate: number;
}

function initialRows(items: RematchItem[]): RowState[] {
  return items.map((it) => ({ checked: it.status === "moved", candidate: -1 }));
}

function selectedChoices(items: RematchItem[], rows: RowState[]): RematchChoice[] {
  const out: RematchChoice[] = [];
  items.forEach((it, k) => {
    const r = rows[k];
    if (it.status === "moved" && r.checked && it.location) out.push({ page: it.page, index: it.index, to: it.location });
    if (it.status === "ambiguous" && r.candidate >= 0 && it.candidates[r.candidate]) {
      out.push({ page: it.page, index: it.index, to: it.candidates[r.candidate] });
    }
  });
  return out;
}

function Results(props: { items: RematchItem[]; algoOnly: boolean; done: (v: RematchChoice[] | null) => void }) {
  const { items } = props;
  const phone = isPhone.value;
  const [rows, setRows] = useState<RowState[]>(() => initialRows(items));
  const set = (k: number, patch: Partial<RowState>) => setRows(rows.map((r, i) => (i === k ? { ...r, ...patch } : r)));
  const count = (s: RematchStatus) => items.filter((i) => i.status === s).length;
  const staleSrc = items.some((it) => it.hasSrc && it.status !== "unchanged" && it.status !== "notFound");
  const suggestions = suggestedChoices(items);

  return (
    <>
      <div class="dlg-body">
        <p class="rm-summary" data-testid="rematch-summary">
          {t("rematch.summary", "{unchanged} unchanged · {moved} moved · {ambiguous} several matches · {notFound} not found", {
            unchanged: count("unchanged"),
            moved: count("moved"),
            ambiguous: count("ambiguous"),
            notFound: count("notFound"),
          })}
        </p>
        {props.algoOnly && (
          <p class="dlg-note">{t("rematch.algoNote", "Line numbers were recomputed with this app's line numbering version.")}</p>
        )}
        <p class="dlg-note">{t("rematch.pageComments", "Page comments (text before the first quote) stay on their page.")}</p>
        {staleSrc && (
          <p class="dlg-note rm-warn">
            {t("rematch.srcNote", "Some quotes have a src field. It is kept as written and may be outdated where the quote moved.")}
          </p>
        )}
        <ul class={phone ? "rm-list rm-list--phone" : "rm-list"} aria-label={t("rematch.listLabel", "Quotes")}>
          {items.map((it, k) => {
            const r = rows[k];
            return (
              <li key={`${it.page}-${it.index}`} class={`rm-row rm-row--${it.status}`} data-status={it.status}>
                <div class="rm-pos">
                  {!phone && it.status === "moved" && (
                    <input
                      type="checkbox"
                      checked={r.checked}
                      aria-label={t("rematch.applyRow", "Apply this move")}
                      onChange={(e) => set(k, { checked: (e.currentTarget as HTMLInputElement).checked })}
                    />
                  )}
                  <span class={`rm-badge rm-badge--${it.status}`}>{statusLabel(it.status)}</span>
                  <span class="rm-where">
                    {oldStr(it)}
                    {it.status === "moved" && it.location && <> → {locStr(it.location)}</>}
                  </span>
                </div>
                <div class="rm-quote" title={it.quote}>
                  {excerpt(it.quote) || t("rematch.emptyQuote", "(empty quote)")}
                </div>
                {it.status === "ambiguous" &&
                  (phone ? (
                    <div class="rm-note">
                      {t("rematch.keptCandidates", "Kept in place. Candidates: {list}", { list: it.candidates.map(locStr).join(", ") })}
                    </div>
                  ) : (
                    <label class="rm-note">
                      {t("rematch.choose", "Move to:")}{" "}
                      <select
                        value={String(r.candidate)}
                        onChange={(e) => set(k, { candidate: Number((e.currentTarget as HTMLSelectElement).value) })}
                      >
                        <option value="-1">{t("rematch.keep", "Keep original position")}</option>
                        {it.candidates.map((c, ci) => (
                          <option key={ci} value={String(ci)}>
                            {locStr(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                {it.status === "notFound" && (
                  <div class="rm-note rm-warn">{t("rematch.uncertain", "Position uncertain: stays on its original page.")}</div>
                )}
                {it.hasSrc && it.status === "moved" && (
                  <div class="rm-note">{t("rematch.srcRow", "src may be outdated")}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={() => props.done(null)}>
          {t("common.cancel", "Cancel")}
        </button>
        {!phone && (
          <button type="button" class="btn" onClick={() => props.done(selectedChoices(items, rows))}>
            {t("rematch.applySelected", "Apply selected")}
          </button>
        )}
        <button type="button" class="btn btn--primary" data-autofocus="" onClick={() => props.done(suggestions)}>
          {t("rematch.applyAll", "Apply all suggestions")}
        </button>
      </div>
    </>
  );
}

/**
 * Rematch `pages` (imported notes) against the open PDF and let the user choose. Resolves with the
 * notes to import (quotes moved as chosen; page comments untouched), or null when cancelled.
 */
export async function rematchForImport(pages: PageNotes, opts: { algoOnly: boolean }): Promise<PageNotes | null> {
  const d = doc.peek();
  const lc = lineCacheDoc.peek();
  if (!d || !lc || lc.sha256 !== d.sha256 || lc.numPages <= 0) {
    showStatus(t("rematch.notReady", "The PDF is still loading. Try again in a moment."), "error");
    return null;
  }
  const texts = await openDialog<string[][]>(t("rematch.readingTitle", "Rematching quotes"), (close) => (
    <LinesProgress sha256={d.sha256} numPages={lc.numPages} done={close} />
  ));
  if (!texts || doc.peek()?.sha256 !== d.sha256) return null;

  const items = rematchNotes(pages, texts);
  if (items.length === 0) return pages; // only page comments: nothing to rematch

  const choices = await openDialog<RematchChoice[]>(
    t("rematch.title", "Rematch results"),
    (close) => <Results items={items} algoOnly={opts.algoOnly} done={close} />,
    { wide: true },
  );
  if (!choices || doc.peek()?.sha256 !== d.sha256) return null;
  return applyRematch(pages, choices);
}
