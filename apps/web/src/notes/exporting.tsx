// Export (copy / save) and import of review files (§4.7, §4.8 step 1).
import { batch } from "@preact/signals";
import { LINE_ALGO, OVERALL_NOTE, exportReview, parseReview, reviewFileName } from "@pdf-reviewer/core";
import type { ExportResult } from "@pdf-reviewer/core";
import { dirtySinceExport, doc, history, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { logEvent } from "../debug/log";
import { choiceDialog } from "./dialog";
import { setNotesExternal } from "./controller";
import { flush, scheduleSave } from "./persistence";
import { isIOSLike } from "./keys";
import { electronShell } from "../platform/electron";
import { conflictingPages, hashMatches, mergeHistory, mergeImportedNotes } from "./pure";
import { reviewerName } from "../settings/store";
import { rematchForImport } from "../rematch/RematchDialog";
import { attachSynctex, isSynctexFile } from "../synctex";

export function currentReviewer(): string | null {
  return reviewerName();
}

/** Build the export text without touching any state (history is only committed after a successful copy/save). */
function compute(): ExportResult | null {
  const d = doc.peek();
  if (!d) return null;
  return exportReview({
    pdfFileName: d.fileName,
    pdfSha256: d.sha256,
    notes: notes.peek(),
    history: history.peek(),
    exporter: currentReviewer(),
    now: new Date(),
  });
}

/** Text shown in "Full view": identical to what copy/save would produce now, with no side effects. */
export function previewText(): string {
  try {
    return compute()?.text ?? "";
  } catch (err) {
    console.error(err);
    return "";
  }
}

/** The export that copy/save would produce now (no side effects); null without a document. Throws like compute(). */
export function exportNow(): ExportResult | null {
  return compute();
}

/** Record `res` as exported (history entry, "unexported changes" cleared): used after writing it to LaTeX sources. */
export function commitExport(res: ExportResult): void {
  commit(res);
}

/** Debug log: kind + sizes only, never names or text. */
function logExport(kind: string, text: string): void {
  logEvent("info", "app", `export ${kind} (markdown, ${notes.peek().size} pages with notes, ${new TextEncoder().encode(text).length} bytes)`);
}

function commit(res: ExportResult): void {
  batch(() => {
    history.value = res.history;
    dirtySinceExport.value = false;
  });
  scheduleSave();
  void flush();
}

function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  const active = document.activeElement as HTMLElement | null;
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  active?.focus?.({ preventScroll: true });
  return ok;
}

/** Put plain text on the clipboard (async Clipboard API, else the execCommand fallback). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

export async function copyOutput(): Promise<void> {
  let res: ExportResult | null;
  try {
    res = compute();
  } catch (err) {
    showStatus(t("export.failed", "Export failed: {msg}", { msg: String(err) }), "error");
    return;
  }
  if (!res) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(res.text);
    ok = true;
  } catch {
    ok = legacyCopy(res.text);
  }
  if (!ok) {
    showStatus(t("export.copyFailed", "Could not copy to the clipboard."), "error");
    return;
  }
  logExport("copy", res.text);
  commit(res);
  showStatus(t("export.copied", "Copied to the clipboard."));
}

// File System Access handle kept per PDF so the next save overwrites the same file (Chromium).
const saveHandles = new Map<string, any>();

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

async function writeHandle(handle: any, text: string): Promise<void> {
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function saveOutput(): Promise<void> {
  let res: ExportResult | null;
  try {
    res = compute();
  } catch (err) {
    showStatus(t("export.failed", "Export failed: {msg}", { msg: String(err) }), "error");
    return;
  }
  const d = doc.peek();
  if (!res || !d) return;
  const name = reviewFileName(d.fileName, currentReviewer());
  const w = window as any;
  try {
    const existing = saveHandles.get(d.sha256);
    let saved = false;
    if (electronShell) {
      // Desktop app: the page's save picker returns a handle the shell refuses to write (NotAllowedError on
      // createWritable). A download opens the native Save dialog instead (same as storage/saveText.ts).
      download(name, res.text);
      saved = true;
    } else if (existing) {
      try {
        await writeHandle(existing, res.text);
        saved = true;
      } catch (err) {
        if (isAbort(err)) return;
        saveHandles.delete(d.sha256); // permission lost or file gone: ask again
      }
    }
    if (!saved) {
      if (typeof w.showSaveFilePicker === "function") {
        // Called without any await before it, so the user activation is still valid.
        const handle = await w.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: "Markdown", accept: { "text/markdown": [".md"] } }],
        });
        await writeHandle(handle, res.text);
        saveHandles.set(d.sha256, handle);
      } else if (isIOSLike() && typeof navigator.canShare === "function") {
        const file = new File([res.text], name, { type: "text/markdown" });
        if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
        else download(name, res.text);
      } else {
        download(name, res.text);
      }
    }
  } catch (err) {
    if (isAbort(err)) return;
    showStatus(t("export.saveFailed", "Could not save the file: {msg}", { msg: String(err) }), "error");
    return;
  }
  logExport("save", res.text);
  commit(res);
  showStatus(t("export.saved", "Saved {name}", { name }));
}

export async function importReview(file: File): Promise<void> {
  const d = doc.peek();
  if (!d) return;
  // A .synctex.gz picked with the Import button (§10.1) is not a review.
  if (isSynctexFile(file)) {
    await attachSynctex(file);
    return;
  }
  let parsed;
  try {
    parsed = parseReview(await file.text());
  } catch (err) {
    showStatus(t("import.failed", "Could not read this review file: {msg}", { msg: String(err) }), "error");
    return;
  }
  if (parsed.pages.size === 0 && parsed.history.length === 0 && !parsed.overall.trim()) {
    showStatus(t("import.empty", "No notes found in this file."), "error");
    return;
  }

  // §4.8 step 1: warn when the review belongs to another PDF or another line numbering version.
  const hashOk = hashMatches(parsed.sha256, d.sha256);
  const algoOk = parsed.lineAlgo === null || parsed.lineAlgo === LINE_ALGO;
  if (!hashOk || !algoOk) {
    const message = !hashOk
      ? t(
          "import.warnHash",
          "This review was written for a different PDF (sha256:{hash}). Page and line positions may not match.",
          { hash: (parsed.sha256 ?? "").slice(0, 8) },
        )
      : t("import.warnAlgo", "This review was written with a different line numbering version. Line positions may not match.");
    const choice = await choiceDialog({
      title: t("import.warnTitle", "Review does not match this PDF"),
      message: <p>{message}</p>,
      buttons: [
        { id: "cancel", label: t("common.cancel", "Cancel"), primary: true },
        { id: "rematch", label: t("import.rematch", "Rematch and import") },
        { id: "asis", label: t("import.asIs", "Import as is") },
      ],
    });
    if (choice === "rematch") {
      // §4.8 steps 2-3: results screen; the chosen moves are applied before the normal import below.
      const rematched = await rematchForImport(parsed.pages, { algoOnly: hashOk });
      if (!rematched) return;
      parsed = { ...parsed, pages: rematched };
    } else if (choice !== "asis") return;
  }

  // The overall comment is merged like a page (key OVERALL_NOTE); rematching never moves it.
  const imported = new Map(parsed.pages);
  if (parsed.overall.trim()) imported.set(OVERALL_NOTE, parsed.overall);

  // Pages that already have notes: ask (default = append per page).
  let mode: "append" | "replace" = "append";
  const conflicts = conflictingPages(notes.peek(), imported);
  const conflictLabels = conflicts.map((p) => (p === OVERALL_NOTE ? t("overall.title", "Overall comment") : String(p)));
  if (conflicts.length > 0) {
    const choice = await choiceDialog({
      title: t("import.conflictTitle", "Pages already have notes"),
      message: (
        <p>
          {t("import.conflictBody", "{n} page(s) already have notes: {pages}. Append the imported text, or replace?", {
            n: conflicts.length,
            pages: conflictLabels.slice(0, 20).join(", ") + (conflicts.length > 20 ? ", ..." : ""),
          })}
        </p>
      ),
      buttons: [
        { id: "append", label: t("import.append", "Append per page"), primary: true },
        { id: "replace", label: t("import.replace", "Replace") },
        { id: "cancel", label: t("common.cancel", "Cancel") },
      ],
    });
    if (choice !== "append" && choice !== "replace") return;
    mode = choice;
  }

  // The document may have changed while dialogs were open.
  if (doc.peek()?.sha256 !== d.sha256) return;
  const merged = mergeImportedNotes(notes.peek(), imported, mode);
  // History: imported entries first (they are the review's own record), then current ones not contained in them.
  history.value = mergeHistory(history.peek(), parsed.history);
  setNotesExternal(merged);
  logEvent("info", "app", `import review (${mode}, ${parsed.pages.size} pages, ${file.size} bytes)`);
  void flush();
  showStatus(
    parsed.overall.trim()
      ? t("import.doneOverall", "Imported the overall comment and notes for {n} page(s).", { n: parsed.pages.size })
      : t("import.done", "Imported notes for {n} page(s).", { n: parsed.pages.size }),
  );
}
