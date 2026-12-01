// Notes pane: page header, per-page editor, export buttons (§2.1, §8).
import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { parseNote } from "@pdf-reviewer/core";
import { actions } from "../app/actions";
import { currentPage, dirtySinceExport, doc, notes, notesReadOnly, pagesWithNotes, pdfViewingPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { attachEditor, goPageDelta, goPageWithNotes, goToPage } from "./controller";
import { DialogHost } from "./dialog";
import { TextareaEditor } from "./editor";
import type { NotesEditor } from "./editor";
import { keyName } from "./keys";
import { openFullView, openOutOfRange } from "./NotesDialogs";
import { openAbout } from "../about/About";
import { openSettings } from "../settings/SettingsDialog";
import { settings, updateSettings } from "../settings/store";
import { outOfRangePages } from "./pure";
import { DetachButton } from "../session/DetachButton";
import { UpdateButton } from "../pwa/UpdateButton";
import { prettyEditorOn, prettySupported, setPrettyEditor } from "../editor-cm/prefs";
import { installNotesReveal } from "../recall/notesRecall";
import "./lifecycle";
import "./notes.css";

// Monospace toggle lives in the settings store (migrated from the legacy notes-monospace key).
const monospace = {
  get value(): boolean {
    return settings.value.monospace;
  },
};
function toggleMono(): void {
  updateSettings({ monospace: !settings.peek().monospace });
}

/** PageDown/PageUp (and Alt variants) inside the editor (§6). */
function onEditorKey(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  const name = keyName(e);
  if (name !== "PageDown" && name !== "PageUp") return;
  e.preventDefault();
  const dir = name === "PageDown" ? 1 : -1;
  void (e.altKey ? goPageWithNotes(dir) : goPageDelta(dir));
}

function hasUnclosedFence(text: string): boolean {
  if (!text) return false;
  try {
    return parseNote(text).hasUnclosedFence;
  } catch {
    return false;
  }
}

export function NotesPane() {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cmRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<NotesEditor | null>(null);
  /** Caret/focus carried over when switching between plain and pretty mode (§8.1). */
  const handoffRef = useRef<{ cursor: number; focused: boolean } | null>(null);
  const pretty = prettyEditorOn();

  useEffect(() => installNotesReveal(), []);

  useEffect(() => {
    let ed: NotesEditor | null = null;
    let off: Array<() => void> = [];
    let cancelled = false;
    const handoff = handoffRef.current;
    const mount = (e: NotesEditor) => {
      ed = e;
      editorRef.current = e;
      off = [e.onKeyDown(onEditorKey), attachEditor(e)];
      if (handoff) {
        e.setCursor(Math.min(handoff.cursor, e.getValue().length));
        if (handoff.focused) e.focus();
      }
    };
    if (!pretty) {
      mount(new TextareaEditor(taRef.current!));
    } else {
      // CodeMirror (vendor-codemirror chunk) is loaded only when pretty mode is on (§8.1, §12.3).
      import("../editor-cm/CodeMirrorEditor").then(
        (m) => {
          if (!cancelled && cmRef.current) mount(new m.CodeMirrorEditor(cmRef.current, { page: currentPage.peek().page }));
        },
        (err) => {
          console.error("[notes] pretty editor failed to load", err);
          showStatus(t("notes.prettyFailed", "The pretty editor could not be loaded; using the plain editor."), "error");
          if (!cancelled) setPrettyEditor(false);
        },
      );
    }
    return () => {
      cancelled = true;
      if (ed) {
        handoffRef.current = { cursor: ed.getCursor(), focused: ed.hasFocus() };
        off.forEach((f) => f());
        ed.destroy();
      }
      editorRef.current = null;
    };
  }, [pretty]);

  const d = doc.value;
  const page = currentPage.value.page;
  const numPages = d?.numPages ?? 0;
  const readOnly = notesReadOnly.value;
  const text = notes.value.get(page) ?? "";
  const unclosed = hasUnclosedFence(text);
  const oor = outOfRangePages(notes.value, numPages);
  const withNotes = pagesWithNotes.value;
  const hasPrevNotes = [...withNotes].some((p) => p < page);
  const hasNextNotes = [...withNotes].some((p) => p > page && (numPages === 0 || p <= numPages));
  const viewing = pdfViewingPage.value;

  return (
    <div class="notes">
      <div class="notes-head">
        <button type="button" class="btn btn--icon" onClick={() => void goPageWithNotes(-1)} disabled={!hasPrevNotes} aria-label={t("notes.prevNotes", "Previous page with notes")} title={t("notes.prevNotes", "Previous page with notes")}>
          «
        </button>
        <button type="button" class="btn btn--icon" onClick={() => void goPageDelta(-1)} disabled={page <= 1} aria-label={t("notes.prev", "Previous page")} title={t("notes.prev", "Previous page")}>
          ◀
        </button>
        <span class="notes-page" aria-live="polite">
          {numPages > 0 ? `${page}p / ${numPages}` : `${page}p`}
        </span>
        <button type="button" class="btn btn--icon" onClick={() => void goPageDelta(1)} disabled={numPages > 0 && page >= numPages} aria-label={t("notes.next", "Next page")} title={t("notes.next", "Next page")}>
          ▶
        </button>
        <button type="button" class="btn btn--icon" onClick={() => void goPageWithNotes(1)} disabled={!hasNextNotes} aria-label={t("notes.nextNotes", "Next page with notes")} title={t("notes.nextNotes", "Next page with notes")}>
          »
        </button>
        <span class="notes-spacer" />
        <UpdateButton compact />
        {prettySupported && (
          <button
            type="button"
            class="btn btn--toggle"
            data-testid="notes-pretty"
            aria-pressed={pretty}
            onClick={() => setPrettyEditor(!pretty)}
            title={t("notes.pretty", "Pretty mode: render Markdown and quote cards while editing")}
          >
            {t("notes.prettyShort", "Pretty")}
          </button>
        )}
        <button type="button" class="btn btn--toggle" aria-pressed={monospace.value} onClick={toggleMono} title={t("notes.mono", "Monospace font")}>
          {t("notes.monoShort", "Mono")}
        </button>
        <DetachButton pane="notes" />
      </div>

      {readOnly && (
        <div class="notes-banner notes-banner--warn" role="status">
          {t("notes.readOnly", "Read-only: this PDF is open in another tab.")}
        </div>
      )}
      {oor.length > 0 && (
        <button type="button" class="notes-banner notes-banner--btn" onClick={openOutOfRange}>
          {t("oor.button", "Out-of-range pages ({n})", { n: oor.length })}
        </button>
      )}
      {viewing !== null && viewing !== page && (
        <button type="button" class="notes-banner notes-banner--btn" onClick={() => void goToPage(viewing)}>
          {t("notes.pdfViewing", "PDF is viewing {p}p", { p: viewing })}
        </button>
      )}
      {unclosed && (
        <div class="notes-banner notes-banner--warn" role="alert">
          {t("notes.unclosedFence", "This note has an unclosed code fence. It will be closed automatically on export.")}
        </div>
      )}

      <textarea
        ref={taRef}
        hidden={pretty}
        class={monospace.value ? "notes-editor notes-editor--mono" : "notes-editor"}
        aria-label={t("notes.editorLabel", "Notes for page {p}", { p: page })}
        spellcheck={false}
        placeholder={t("notes.placeholder", "Notes for this page (Markdown)")}
      />
      <div ref={cmRef} class={monospace.value ? "notes-cm notes-cm--mono" : "notes-cm"} hidden={!pretty} />

      <div class="notes-foot">
        <span class={dirtySinceExport.value ? "notes-dirty notes-dirty--on" : "notes-dirty"} role="status">
          {dirtySinceExport.value ? t("notes.unsaved", "Unsaved changes (not exported)") : ""}
        </span>
        <span class="notes-spacer" />
        <button type="button" class="btn" onClick={openFullView}>
          {t("notes.fullView", "Full view")}
        </button>
        <button type="button" class="btn" onClick={() => void actions.copyOutput()}>
          {t("notes.copy", "Copy")}
        </button>
        <button type="button" class="btn" onClick={() => void actions.saveOutput()}>
          {t("notes.save", "Save")}
        </button>
        <button type="button" class="btn" onClick={() => fileRef.current?.click()}>
          {t("notes.import", "Import")}
        </button>
        <button type="button" class="btn btn--icon" data-testid="notes-settings" aria-label={t("settings.title", "Settings")} title={t("settings.title", "Settings")} onClick={() => void openSettings()}>
          {"⚙"}
        </button>
        <button type="button" class="btn" onClick={() => void openAbout()}>
          {t("about.button", "About")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".md,.markdown,text/markdown,text/plain,.gz,.synctex"
          hidden
          onChange={(e) => {
            const input = e.currentTarget as HTMLInputElement;
            const f = input.files?.[0];
            input.value = "";
            if (f) void actions.importReview(f);
          }}
        />
      </div>
      <DialogHost />
    </div>
  );
}
