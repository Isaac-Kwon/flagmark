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
import { handleTypingKey } from "./typingKeys";
import { FormatToolbar, trackFormats } from "./FormatToolbar";
import { OverallPane, overallPaneAvailable, overallPaneShown, setOverallPane } from "./OverallPane";
import { openDeleteNotes, openFullView, openOutOfRange } from "./NotesDialogs";
import { openAbout } from "../about/About";
import { openSettings } from "../settings/SettingsDialog";
import { settings, updateSettings } from "../settings/store";
import { isBlank, outOfRangePages } from "./pure";
import { DetachButton } from "../session/DetachButton";
import { detachedPane, windowRole } from "../session";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { ThemeToggle } from "../app/ThemeToggle";
import { prettyEditorOn, prettySupported, setPrettyEditor } from "../editor-cm/prefs";
import { installNotesReveal } from "../recall/notesRecall";
import "./lifecycle";
import "./menu";
import { updateAttention } from "../pwa/UpdateButton";
import { OfflineBadge } from "../pwa/OfflineBadge";
import { FullView, fullViewSplitShown, fullViewSplitToggleAvailable, notesOnlyWindow, setFullViewSplit } from "./FullView";
import { AiDock } from "../ai/panel/AiDock";
import { NotesQuickAccess } from "../ai/quick/notesQuick";
import { InlineSuggestions } from "../ai/inline/InlineSuggestions";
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

/** Typing keys (./typingKeys.ts) and PageDown/PageUp (+Alt) inside the editor (§6). */
function onEditorKey(e: KeyboardEvent): void {
  if (handleTypingKey(e)) return;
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
      off = [e.onKeyDown(onEditorKey), attachEditor(e), trackFormats(e)];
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
          showStatus(t("notes.prettyFailed", "The formatted view could not be loaded; showing raw Markdown."), "error");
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
  const anyNotes = [...notes.value.values()].some((v) => !isBlank(v));

  // The theme toggle sits in the PDF toolbar; show it here when this window has no PDF pane.
  const pdfHere = windowRole.kind === "detached" ? windowRole.pane === "pdf" : detachedPane.value !== "pdf";
  // Notes-only window (desktop): the full view can sit beside the editor (split, Settings / View menu toggle).
  // In a window with both panes the same toggle shows it as a third pane (app/App.tsx).
  const notesOnly = notesOnlyWindow();
  const split = fullViewSplitShown();
  const splitToggle = fullViewSplitToggleAvailable();
  const overallOn = overallPaneShown();

  const pane = (
    <div class="notes">
      <div class="notes-head tb" role="toolbar" aria-label={t("notes.toolbar", "Notes tools")}>
        <span class="tb-group">
          <IconButton icon="chevrons-left" label={t("notes.prevNotes", "Previous page with notes")} onClick={() => void goPageWithNotes(-1)} disabled={!hasPrevNotes} />
          <IconButton icon="chevron-left" label={t("notes.prev", "Previous page")} onClick={() => void goPageDelta(-1)} disabled={page <= 1} />
          <span class="notes-page" aria-live="polite">
            {numPages > 0 ? `${page}p / ${numPages}` : `${page}p`}
          </span>
          <IconButton icon="chevron-right" label={t("notes.next", "Next page")} onClick={() => void goPageDelta(1)} disabled={numPages > 0 && page >= numPages} />
          <IconButton icon="chevrons-right" label={t("notes.nextNotes", "Next page with notes")} onClick={() => void goPageWithNotes(1)} disabled={!hasNextNotes} />
        </span>
        <span class="notes-spacer" />
        <span class="tb-group">
          {prettySupported && (
            <button
              type="button"
              class="btn mode-switch"
              data-testid="notes-pretty"
              aria-pressed={pretty}
              onClick={() => setPrettyEditor(!pretty)}
              title={t("notes.pretty", "Switch between raw Markdown and the formatted view (quote cards, headings, code)")}
            >
              <span class={pretty ? "mode-switch__opt" : "mode-switch__opt is-on"}>{t("notes.modeMarkdown", "Markdown")}</span>
              <span class={pretty ? "mode-switch__opt is-on" : "mode-switch__opt"}>{t("notes.modeFormatted", "Formatted")}</span>
            </button>
          )}
          <button type="button" class="btn btn--toggle" aria-pressed={monospace.value} onClick={toggleMono} title={t("notes.mono", "Monospace font")}>
            <Icon name="type" />
            <span class="btn-text">{t("notes.monoShort", "Mono")}</span>
          </button>
        </span>
        {overallPaneAvailable() && (
          <IconButton
            icon="panel-top"
            class="btn--toggle"
            data-testid="notes-overall-toggle"
            aria-pressed={overallOn}
            label={overallOn ? t("overall.hide", "Hide the overall comment pane") : t("overall.show", "Show the overall comment pane (about the whole PDF)")}
            onClick={() => setOverallPane(!overallOn)}
          />
        )}
        {splitToggle && (
          <IconButton
            icon="columns"
            class="btn--toggle"
            data-testid="notes-split-toggle"
            aria-pressed={split}
            label={split ? t("fullView.splitHide", "Hide the full view beside the notes") : t("fullView.splitShow", "Show the full view beside the notes")}
            onClick={() => setFullViewSplit(!split)}
          />
        )}
        {!pdfHere && <ThemeToggle />}
        <DetachButton pane="notes" />
      </div>

      {overallOn && <OverallPane page={page} />}

      {readOnly && (
        <div class="banner banner--warn notes-banner" role="status">
          <Icon name="lock" />
          {t("notes.readOnly", "Read-only: this PDF is open in another tab.")}
        </div>
      )}
      {oor.length > 0 && (
        <button type="button" class="banner banner--warn notes-banner" onClick={openOutOfRange}>
          <Icon name="alert" />
          {t("oor.button", "Out-of-range pages ({n})", { n: oor.length })}
        </button>
      )}
      {viewing !== null && viewing !== page && (
        <button type="button" class="banner notes-banner" onClick={() => void goToPage(viewing)}>
          <Icon name="locate" />
          {t("notes.pdfViewing", "PDF is viewing {p}p", { p: viewing })}
        </button>
      )}
      {unclosed && (
        <div class="banner banner--warn notes-banner" role="alert">
          <Icon name="alert" />
          {t("notes.unclosedFence", "This note has an unclosed code fence. It will be closed automatically on export.")}
        </div>
      )}

      {settings.value.formatToolbar && <FormatToolbar />}

      <textarea
        ref={taRef}
        hidden={pretty}
        class={monospace.value ? "notes-editor notes-editor--mono" : "notes-editor"}
        aria-label={t("notes.editorLabel", "Notes for page {p}", { p: page })}
        spellcheck={false}
        placeholder={t(
          "notes.placeholder",
          "Notes for this page (Markdown).\n\nText written here, before any quote, is a page comment: about the page as a whole.\nQuote text from the PDF (Quote button, Q) and write below the quote: that is a comment on those lines.",
        )}
      />
      <div ref={cmRef} class={monospace.value ? "notes-cm notes-cm--mono" : "notes-cm"} hidden={!pretty} />
      <NotesQuickAccess />
      <InlineSuggestions />

      {/* AI jobs of this window (docs/LLM.md A.6): a status bar that expands into the AI panel. */}
      <AiDock />

      <div class="notes-foot">
        <span class={dirtySinceExport.value ? "notes-dirty notes-dirty--on" : "notes-dirty"} role="status">
          {dirtySinceExport.value ? t("notes.unsaved", "Unsaved changes (not exported)") : ""}
        </span>
        {/* Without a PDF pane in this window the offline status sits in the footer flow, never over its buttons. */}
        {!pdfHere && <OfflineBadge inline />}
        <span class="notes-spacer" />
        <IconButton
          icon="trash"
          variant="danger"
          data-testid="notes-delete"
          label={t("deleteNotes.button", "Delete notes (this page, all pages, or with the overall comment)…")}
          disabled={!d || readOnly || !anyNotes}
          onClick={() => void openDeleteNotes()}
        />
        <IconButton icon="file-text" variant="ghost" label={t("notes.fullView", "Full view")} text={t("notes.fullView", "Full view")} onClick={openFullView} />
        <IconButton icon="upload" variant="ghost" label={t("notes.import", "Import")} text={t("notes.import", "Import")} onClick={() => fileRef.current?.click()} />
        <IconButton icon="download" variant="plain" label={t("notes.save", "Save")} text={t("notes.save", "Save")} onClick={() => void actions.saveOutput()} />
        <IconButton icon="copy" variant="primary" label={t("notes.copy", "Copy")} text={t("notes.copy", "Copy")} onClick={() => void actions.copyOutput()} />
        <span class="notes-foot-sep" aria-hidden="true" />
        <IconButton
          icon="sliders"
          label={t("settings.title", "Settings")}
          class={updateAttention.value ? "has-update-dot" : undefined}
          data-testid="notes-settings"
          onClick={() => void openSettings()}
        />
        <IconButton icon="info" label={t("about.button", "About")} onClick={() => void openAbout()} />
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
  if (!notesOnly) return pane;
  return (
    <div class="notes-split" data-testid="notes-split" data-split={split ? "on" : "off"}>
      {pane}
      {split && (
        <aside class="notes-split__full">
          <FullView variant="split" onGoTo={(p) => void goToPage(p)} />
        </aside>
      )}
    </div>
  );
}
