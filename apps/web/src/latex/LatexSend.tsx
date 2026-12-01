// File ▸ Send to LaTeX sources… (desktop app only, spec §10.8). The shell finds the main .tex file of the open PDF
// (SyncTeX, latexmk .fls, embedded map, file name), loads the sources, and this dialog plans one of three actions
// with the pure merge module (packages/merge, loaded on demand) and shows the result before anything is written:
//   comments  write <main>-review.tex for \usepackage[comments=…]{reviewable} (the sources stay untouched; default)
//   insert    add % comment blocks to the sources (§10.4)
//   remove    delete those blocks again
// Planning runs here, in the web layer, so the merge rules update with web releases; the shell only reads and writes
// files it loaded itself, and only when they did not change since.
import { signal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ExportResult } from "@pdf-reviewer/core";
import { doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { commitExport, copyText, exportNow } from "../notes/exporting";
import { electronShell } from "../platform/electron";
import type { LatexFindResult, LatexHow, LatexProjectData, LatexWriteResult } from "../../../electron/src/shellApi";
import "./latex.css";

type Action = "comments" | "insert" | "remove";
type MergeModule = typeof import("../../../../packages/merge/src/merge");
type DiffModule = typeof import("../../../../packages/merge/src/diff");
type MarkModule = typeof import("../../../../packages/merge/src/mark");

/** Kept for the session: the last action and the mark option. */
const lastAction = signal<Action>("comments");
const withMarks = signal(false);

const latexApi = () => electronShell?.latex ?? null;

/** Shown in File ▸ only in the desktop app with a shell that has the LaTeX API. */
export const latexSendAvailable = (): boolean => latexApi() !== null;

function howLabel(how: LatexHow): string {
  switch (how) {
    case "remembered":
      return t("latex.how.remembered", "your earlier choice");
    case "synctex":
      return t("latex.how.synctex", "found through SyncTeX");
    case "fls":
      return t("latex.how.fls", "found through latexmk's .fls file");
    case "map":
      return t("latex.how.map", "found through the PDF's source map");
    case "name":
      return t("latex.how.name", "same name as the PDF");
    case "single":
      return t("latex.how.single", "the only main file next to the PDF");
    case "chosen":
      return t("latex.how.chosen", "chosen by you");
  }
}

function errorText(r: Extract<LatexWriteResult, { ok: false }>): string {
  if (r.code === "changed") return t("latex.err.changed", "{file} changed on disk after it was read. Nothing was written. Reload and try again.", { file: r.detail });
  if (r.code === "forbidden") return t("latex.err.forbidden", "{file} cannot be written by PDF Reviewer. Nothing was written.", { file: r.detail });
  if (r.code === "no-project") return t("latex.err.noProject", "The sources are no longer loaded. Reload and try again.");
  return t("latex.err.io", "Could not write: {msg}", { msg: r.detail });
}

const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** Options of \usepackage[…]{reviewable} in the main file (comments removed), or null when it is not loaded. */
function reviewableOptions(mainText: string): string | null {
  const code = mainText.replace(/(^|[^\\])%.*$/gm, "$1");
  const m = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\breviewable\b[^}]*\}/.exec(code);
  return m ? (m[1] ?? "") : null;
}

interface Loaded {
  find: LatexFindResult;
  project: LatexProjectData | null;
  merge: MergeModule;
  diff: DiffModule;
  mark: MarkModule;
  existingComments: string | null;
}

async function loadAll(sha: string, how: "find" | "choose"): Promise<Loaded> {
  const api = latexApi()!;
  const [find, merge, diff, mark] = await Promise.all([
    how === "choose" ? api.choose(sha) : api.find(sha),
    import("../../../../packages/merge/src/merge"),
    import("../../../../packages/merge/src/diff"),
    import("../../../../packages/merge/src/mark"),
  ]);
  const project = find.main ? await api.load(sha) : null;
  const existingComments = project ? await api.readComments(project.token, `${stem(project.main)}-review.tex`) : null;
  return { find, project, merge, diff, mark, existingComments };
}

function LatexSend(props: { close: () => void }) {
  const d = doc.value;
  const [state, setState] = useState<{ phase: "loading" } | { phase: "ready"; data: Loaded } | { phase: "error"; msg: string }>({ phase: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirtyOk, setDirtyOk] = useState(false);
  const action = lastAction.value;

  const run = (how: "find" | "choose") => {
    if (!d) return;
    setError(null);
    setState((s) => (how === "find" || s.phase !== "ready" ? { phase: "loading" } : s));
    loadAll(d.sha256, how)
      .then((data) => setState({ phase: "ready", data }))
      .catch((err) => setState({ phase: "error", msg: String((err as Error)?.message ?? err) }));
  };
  useEffect(() => run("find"), [d?.sha256]);

  // The review as copy/save would export it now (also the source of the comment ids).
  const review = useMemo<ExportResult | null>(() => {
    try {
      return exportNow();
    } catch {
      return null;
    }
  }, [notes.value, d?.sha256]);

  const data = state.phase === "ready" ? state.data : null;
  const project = data?.project ?? null;
  const fileSet = useMemo(() => (project ? new Map(project.files.map((f) => [f.key, { text: f.text, writable: f.writable }])) : null), [project]);
  const commentsName = project ? `${stem(project.main)}-review.tex` : "";
  const mainText = project?.files.find((f) => f.key === project.main)?.text ?? "";

  const plan = useMemo(() => {
    if (!data || !project || !fileSet || !review) return null;
    const m = data.merge;
    if (action === "comments") {
      const p = m.planCommentsFile(review.text, fileSet, { main: project.main, pdfName: d?.fileName });
      return { kind: "comments" as const, text: p.text, report: p.report, total: p.entries.length };
    }
    if (action === "insert") {
      const p = m.planMerge(review.text, fileSet, { main: project.main, mark: withMarks.value });
      return { kind: "edits" as const, edits: p.edits, report: m.formatReport(p.report, { dryRun: true }), placed: p.report.placed.length + p.report.replaced.length, unplaced: p.report.unplaced.length };
    }
    const p = m.planRemove(fileSet, undefined, { main: project.main });
    return { kind: "edits" as const, edits: p.edits, report: m.formatRemoveReport(p.report, { dryRun: true }), placed: p.report.removed.length, unplaced: 0 };
  }, [data, project, fileSet, review, action, withMarks.value]);

  const opts = reviewableOptions(mainText);
  const hasCommentsOption = opts !== null && new RegExp(`(^|,)\\s*comments\\s*=\\s*\\{?\\s*${commentsName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}?\\s*(,|$)`).test(opts);
  const suggested = `\\usepackage[comments=${commentsName}]{reviewable}`;
  const touchesSources = action !== "comments";
  const dirty = !!project?.git.repo && project.git.dirty.length > 0;
  const nothing = !plan || (plan.kind === "comments" ? plan.total === 0 : plan.edits.length === 0);
  const canApply = !busy && !nothing && !(touchesSources && dirty && !dirtyOk);

  const apply = async () => {
    const api = latexApi();
    if (!api || !project || !plan || !review) return;
    setBusy(true);
    setError(null);
    try {
      let r: LatexWriteResult;
      if (plan.kind === "comments") r = await api.writeComments(project.token, commentsName, plan.text, data!.existingComments);
      else r = await api.write(project.token, plan.edits.map((e) => ({ key: e.path, original: e.original, updated: e.updated })));
      if (!r.ok) {
        setError(errorText(r));
        return;
      }
      if (action !== "remove") commitExport(review);
      showStatus(
        action === "comments"
          ? t("latex.done.comments", "Wrote {file}.", { file: commentsName })
          : action === "insert"
            ? t("latex.done.insert", "Inserted comment blocks into {n} file(s){bak}.", { n: r.written, bak: r.backups ? t("latex.done.bak", " (originals saved as .bak)") : "" })
            : t("latex.done.remove", "Removed comment blocks from {n} file(s){bak}.", { n: r.written, bak: r.backups ? t("latex.done.bak", " (originals saved as .bak)") : "" }),
      );
      props.close();
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  if (!d) return null;
  if (state.phase === "loading")
    return (
      <div class="dlg-body latex-send" data-testid="latex-send">
        <p class="dlg-note" aria-live="polite">
          {t("latex.finding", "Looking for the LaTeX sources…")}
        </p>
      </div>
    );
  if (state.phase === "error")
    return (
      <div class="dlg-body latex-send" data-testid="latex-send">
        <p class="latex-error">{state.msg}</p>
        <div class="dlg-actions">
          <button type="button" class="btn" onClick={props.close}>
            {t("common.close", "Close")}
          </button>
        </div>
      </div>
    );

  const found = data!.find.main;
  return (
    <>
      <div class="dlg-body latex-send" data-testid="latex-send">
        <div class="latex-main" data-testid="latex-main">
          {found ? (
            <>
              <div class="latex-main__path">
                <code title={found.path}>{found.path}</code>
              </div>
              <span class="latex-main__how" data-testid="latex-how" data-how={found.how}>
                {howLabel(found.how)}
              </span>
            </>
          ) : (
            <p class="dlg-note" data-testid="latex-notfound">
              {data!.find.pdfKnown
                ? t("latex.notFound", "The main .tex file of this PDF was not found next to it. Choose it once; it is remembered for this PDF.")
                : t("latex.noPath", "This PDF was not opened from a file on disk, so its folder is unknown. Choose the main .tex file.")}
            </p>
          )}
          <button type="button" class="btn btn--sm" data-testid="latex-choose" disabled={busy} onClick={() => run("choose")}>
            {found ? t("latex.change", "Change…") : t("latex.choose", "Choose main .tex file…")}
          </button>
        </div>

        {project && (
          <>
            <fieldset class="latex-actions">
              <legend class="sr-only">{t("latex.action", "Action")}</legend>
              <label>
                <input type="radio" name="latex-action" data-testid="latex-action-comments" checked={action === "comments"} onChange={() => (lastAction.value = "comments")} />
                <span>
                  <b>{t("latex.act.comments", "Write a comments file")}</b>
                  <small>{t("latex.act.commentsHint", "{file} next to the main file; reviewable.sty shows the comments in the PDF. The sources are not changed.", { file: commentsName })}</small>
                </span>
              </label>
              <label>
                <input type="radio" name="latex-action" data-testid="latex-action-insert" checked={action === "insert"} onChange={() => (lastAction.value = "insert")} />
                <span>
                  <b>{t("latex.act.insert", "Insert % comment blocks into the sources")}</b>
                  <small>{t("latex.act.insertHint", "Above each quoted line, between marker lines; removable again.")}</small>
                </span>
              </label>
              <label>
                <input type="radio" name="latex-action" data-testid="latex-action-remove" checked={action === "remove"} onChange={() => (lastAction.value = "remove")} />
                <span>
                  <b>{t("latex.act.remove", "Remove % comment blocks")}</b>
                  <small>{t("latex.act.removeHint", "Deletes every review block (and its \\reviewmark line) from the sources.")}</small>
                </span>
              </label>
            </fieldset>

            {action === "insert" && (
              <label class="latex-check">
                <input
                  type="checkbox"
                  data-testid="latex-mark"
                  checked={withMarks.value}
                  disabled={!data!.mark.loadsReviewable(mainText)}
                  onChange={(e) => (withMarks.value = (e.currentTarget as HTMLInputElement).checked)}
                />{" "}
                {t("latex.mark", "Also add visible \\reviewmark marks (needs \\usepackage{reviewable})")}
              </label>
            )}

            {plan && (
              <p class="latex-summary" data-testid="latex-summary" aria-live="polite">
                {plan.kind === "comments"
                  ? t("latex.sum.comments", "{n} comments: {placed} placed in the sources, {rest} listed at the end of the PDF only.", {
                      n: plan.total,
                      placed: plan.report.placed.length,
                      rest: plan.total - plan.report.placed.length,
                    })
                  : action === "insert"
                    ? t("latex.sum.insert", "{n} blocks to write in {files} file(s); {unplaced} comments not placed.", { n: plan.placed, files: plan.edits.length, unplaced: plan.unplaced })
                    : t("latex.sum.remove", "{n} review blocks in {files} file(s).", { n: plan.placed, files: plan.edits.length })}
              </p>
            )}

            {plan?.kind === "comments" && (
              <div class="latex-usage" data-testid="latex-usage">
                {hasCommentsOption ? (
                  <p class="dlg-note">{t("latex.usage.ok", "{main} already loads this file. Rebuild the PDF to see the comments.", { main: project.main })}</p>
                ) : (
                  <>
                    <p class="dlg-note">
                      {opts === null
                        ? t("latex.usage.add", "To show the comments in the PDF, load reviewable.sty with this option in {main} (PDF Reviewer does not change it):", { main: project.main })
                        : t("latex.usage.option", "To show the comments in the PDF, add the comments option to \\usepackage{reviewable} in {main}:", { main: project.main })}
                    </p>
                    <div class="latex-line">
                      <code data-testid="latex-line">{suggested}</code>
                      <button type="button" class="btn btn--sm" onClick={() => void copyText(suggested).then((ok) => ok && showStatus(t("export.copied", "Copied to the clipboard.")))}>
                        {t("notes.copy", "Copy")}
                      </button>
                    </div>
                  </>
                )}
                {data!.existingComments !== null && <p class="dlg-note">{t("latex.replaces", "Replaces the existing {file}.", { file: commentsName })}</p>}
              </div>
            )}

            {touchesSources && dirty && (
              <div class="latex-warn" data-testid="latex-dirty">
                <p>{t("latex.dirty", "The git working tree has uncommitted changes ({n} files). Commit first, so that the change can be reviewed and undone with git.", { n: project.git.dirty.length })}</p>
                <label>
                  <input type="checkbox" data-testid="latex-dirty-ok" checked={dirtyOk} onChange={(e) => setDirtyOk((e.currentTarget as HTMLInputElement).checked)} />{" "}
                  {t("latex.dirtyOk", "Write anyway")}
                </label>
              </div>
            )}
            {touchesSources && !project.git.repo && <p class="dlg-note">{t("latex.noGit", "Not a git repository: every changed file is first copied to <file>.bak.")}</p>}

            {plan && !nothing && (
              <details class="latex-preview">
                <summary>{plan.kind === "comments" ? t("latex.preview.file", "Show the file") : t("latex.preview.diff", "Show the changes")}</summary>
                <pre data-testid="latex-preview">
                  {plan.kind === "comments"
                    ? plan.text
                    : plan.edits.map((e) => data!.diff.unifiedDiff(e.path, e.original, e.updated)).join("") + "\n" + plan.report}
                </pre>
              </details>
            )}
            {plan?.kind === "comments" && plan.report.unplaced.length > 0 && (
              <details class="latex-preview">
                <summary>{t("latex.unplaced", "Not placed in the sources ({n})", { n: plan.report.unplaced.length })}</summary>
                <ul class="latex-unplaced">
                  {plan.report.unplaced.map((u) => (
                    <li>
                      p. {u.page} · {u.reason}
                      {u.quote && <q>{u.quote.replace(/\s+/g, " ").slice(0, 120)}</q>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {error && (
          <p class="latex-error" role="alert" data-testid="latex-error">
            {error}{" "}
            <button type="button" class="btn btn--sm" onClick={() => run("find")}>
              {t("latex.reload", "Reload")}
            </button>
          </p>
        )}
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={props.close}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="button" class="btn btn--primary" data-autofocus data-testid="latex-apply" disabled={!project || !canApply} onClick={() => void apply()}>
          {action === "comments" ? t("latex.apply.comments", "Write {file}", { file: commentsName || "…" }) : action === "insert" ? t("latex.apply.insert", "Insert") : t("latex.apply.remove", "Remove")}
        </button>
      </div>
    </>
  );
}

export function openLatexSend(): void {
  if (!latexSendAvailable() || !doc.peek()) return;
  void openDialog<void>(t("latex.sendTitle", "Send to LaTeX sources"), (close) => <LatexSend close={() => close(null)} />, { wide: true });
}
