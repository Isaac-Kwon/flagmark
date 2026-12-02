// Notes commands in the menubar (§2.1): File (import, save, copy, full view, email version), Edit (undo / redo, formatting), View
// (editor mode, monospace, formatting toolbar), Go (page navigation, out-of-range pages), Help (shortcut table). Key handling stays where it was
// (keyboardShortcuts.tsx, NotesPane); the menu only shows the same shortcuts (menu/shortcuts.ts).
import { actions } from "../app/actions";
import { currentPage, doc, notes, notesReadOnly, pagesWithNotes } from "../app/state";
import { t } from "../app/i18n";
import { MENU, registerCommand, registerMenuItems } from "../menu/registry";
import { SHORTCUTS } from "../menu/shortcuts";
import { pickFile } from "../menu/pickFile";
import { isEditable } from "../pdf/keys";
import { isPhone } from "../mobile/device";
import { settings, updateSettings } from "../settings/store";
import { prettyEditorOn, prettySupported, setPrettyEditor } from "../editor-cm/prefs";
import { getEditor, getTypingEditor, goPageDelta, goPageWithNotes } from "./controller";
import { FORMATS, runFormat } from "./FormatToolbar";
import { openShortcutsDialog } from "./keyboardShortcuts";
import { openDeleteNotes, openFullView, openOutOfRange } from "./NotesDialogs";
import { openEmailView } from "./emailView";
import { fullViewJumpRequest, fullViewSplitShown, fullViewSplitToggleAvailable, setFullViewSplit } from "./FullView";
import { outOfRangePages } from "./pure";
import { overallPaneAvailable, overallPaneShown, setOverallPane } from "./OverallPane";

const hasDoc = () => !!doc.value;

/** Undo / redo in the field that had focus before the menu opened; the notes editor otherwise. */
function editHistory(which: "undo" | "redo"): void {
  const ed = getTypingEditor();
  const active = document.activeElement;
  if (ed && (ed.hasFocus() || !isEditable(active))) {
    ed[which]?.();
    return;
  }
  document.execCommand(which);
}

let done = false;
export function registerNotesMenu(): void {
  if (done) return;
  done = true;

  // ---- File ----------------------------------------------------------------------------------------
  registerCommand({
    id: "file.importReview",
    label: () => t("menu.importReview", "Import review…"),
    enabled: hasDoc,
    run: () =>
      pickFile(".md,.markdown,text/markdown,text/plain,.gz,.synctex").then((f) => {
        if (f) void actions.importReview(f);
      }),
  });
  registerCommand({ id: "file.save", label: () => t("menu.save", "Save review"), shortcut: SHORTCUTS.save, enabled: hasDoc, run: () => actions.saveOutput() });
  registerCommand({ id: "file.copy", label: () => t("menu.copy", "Copy review"), shortcut: SHORTCUTS.copy, enabled: hasDoc, run: () => actions.copyOutput() });
  registerCommand({ id: "file.fullView", label: () => t("notes.fullView", "Full view"), enabled: hasDoc, run: openFullView });
  registerMenuItems(MENU.file, ["file.importReview"], { group: "import", order: 20 });
  registerCommand({ id: "file.emailView", label: () => t("menu.emailView", "Email version…"), enabled: hasDoc, run: openEmailView });
  registerMenuItems(MENU.file, ["file.save", "file.copy", "file.fullView", "file.emailView"], { group: "export", order: 30 });

  // ---- Edit ----------------------------------------------------------------------------------------
  const canEdit = () => hasDoc() && !notesReadOnly.value;
  registerCommand({ id: "edit.undo", label: () => t("menu.undo", "Undo"), shortcut: SHORTCUTS.undo, enabled: canEdit, run: () => editHistory("undo") });
  registerCommand({ id: "edit.redo", label: () => t("menu.redo", "Redo"), shortcut: SHORTCUTS.redo, enabled: canEdit, run: () => editHistory("redo") });
  registerMenuItems(MENU.edit, ["edit.undo", "edit.redo"], { group: "history", order: 10 });
  registerCommand({
    id: "edit.deleteNotes",
    label: () => t("menu.deleteNotes", "Delete notes…"),
    enabled: () => canEdit() && [...notes.value.values()].some((v) => v.trim() !== ""),
    run: () => void openDeleteNotes(),
  });
  registerMenuItems(MENU.edit, ["edit.deleteNotes"], { group: "delete", order: 90 });
  // Formatting (same commands as the toolbar above the editor and the editor shortcuts).
  for (const f of FORMATS) {
    registerCommand({ id: `edit.format.${f.kind}`, label: f.label, shortcut: f.shortcut, enabled: () => canEdit() && !!getEditor(), run: () => runFormat(f.kind) });
  }
  registerMenuItems(MENU.edit, ["edit.format.bold", "edit.format.italic", "edit.format.strike", "edit.format.code"], { group: "format", order: 20 });
  registerCommand({
    id: "edit.format.check",
    label: () => t("format.check", "Check / uncheck"),
    shortcut: SHORTCUTS.check,
    enabled: () => canEdit() && !!getEditor(),
    run: () => runFormat("check"),
  });
  registerMenuItems(MENU.edit, ["edit.format.heading", "edit.format.bullet", "edit.format.numbered", "edit.format.task", "edit.format.check"], {
    group: "format-block",
    order: 21,
  });

  // ---- View ----------------------------------------------------------------------------------------
  // Formatted mode is not offered on iPhone-class devices (§2.3): hidden there, like the toolbar switch.
  registerCommand({
    id: "view.markdown",
    label: () => t("notes.modeMarkdown", "Markdown"),
    kind: "radio",
    checked: () => !prettyEditorOn(),
    visible: () => prettySupported && !isPhone.value,
    run: () => setPrettyEditor(false),
  });
  registerCommand({
    id: "view.formatted",
    label: () => t("notes.modeFormatted", "Formatted"),
    kind: "radio",
    checked: () => prettyEditorOn(),
    visible: () => prettySupported && !isPhone.value,
    run: () => setPrettyEditor(true),
  });
  registerCommand({
    id: "view.monospace",
    label: () => t("notes.mono", "Monospace font"),
    checked: () => settings.value.monospace,
    run: () => updateSettings({ monospace: !settings.peek().monospace }),
  });
  registerCommand({
    id: "view.formatToolbar",
    label: () => t("menu.formatToolbar", "Formatting toolbar"),
    checked: () => settings.value.formatToolbar,
    run: () => updateSettings({ formatToolbar: !settings.peek().formatToolbar }),
  });
  registerCommand({
    id: "view.overallPane",
    label: () => t("menu.overallPane", "Overall comment pane"),
    checked: overallPaneShown,
    visible: overallPaneAvailable,
    run: () => setOverallPane(!overallPaneShown()),
  });
  registerMenuItems(MENU.view, ["view.markdown", "view.formatted", "-", "view.monospace", "view.formatToolbar", "view.overallPane"], { group: "editor", order: 10 });
  // Full view beside the editor: inside Notes-only windows (detached Notes, or main while the PDF is detached),
  // or as the third pane of a window with both panes (PDF | page notes | full view).
  registerCommand({
    id: "view.fullViewSplit",
    label: () => t("menu.fullViewSplit", "Full view beside notes"),
    checked: fullViewSplitShown,
    visible: fullViewSplitToggleAvailable,
    run: () => setFullViewSplit(!fullViewSplitShown()),
  });
  registerMenuItems(MENU.view, ["view.fullViewSplit"], { group: "window", order: 51 });

  // ---- Go ------------------------------------------------------------------------------------------
  const page = () => currentPage.value.page;
  const numPages = () => doc.value?.numPages ?? 0;
  registerCommand({
    id: "go.prevPage",
    label: () => t("notes.prev", "Previous page"),
    shortcut: SHORTCUTS.prevPage,
    enabled: () => hasDoc() && page() > 1,
    run: () => goPageDelta(-1),
  });
  registerCommand({
    id: "go.nextPage",
    label: () => t("notes.next", "Next page"),
    shortcut: SHORTCUTS.nextPage,
    enabled: () => hasDoc() && (numPages() === 0 || page() < numPages()),
    run: () => goPageDelta(1),
  });
  registerCommand({
    id: "go.prevNotes",
    label: () => t("notes.prevNotes", "Previous page with notes"),
    shortcut: SHORTCUTS.prevNotes,
    enabled: () => hasDoc() && [...pagesWithNotes.value].some((p) => p < page()),
    run: () => goPageWithNotes(-1),
  });
  registerCommand({
    id: "go.nextNotes",
    label: () => t("notes.nextNotes", "Next page with notes"),
    shortcut: SHORTCUTS.nextNotes,
    enabled: () => hasDoc() && [...pagesWithNotes.value].some((p) => p > page() && (numPages() === 0 || p <= numPages())),
    run: () => goPageWithNotes(1),
  });
  registerCommand({
    id: "go.outOfRange",
    label: () => t("menu.outOfRange", "Out-of-range pages…"),
    enabled: () => hasDoc() && outOfRangePages(notes.value, numPages()).length > 0,
    run: openOutOfRange,
  });
  registerMenuItems(MENU.go, ["go.prevPage", "go.nextPage"], { group: "page", order: 10 });
  registerMenuItems(MENU.go, ["go.prevNotes", "go.nextNotes"], { group: "notes", order: 20 });
  registerCommand({
    id: "go.fullViewCurrent",
    label: () => t("menu.fullViewCurrent", "Current page in the full view"),
    visible: fullViewSplitShown,
    run: () => void fullViewJumpRequest.value++,
  });
  registerMenuItems(MENU.go, ["go.fullViewCurrent"], { group: "fullview", order: 35 });
  registerMenuItems(MENU.go, ["go.outOfRange"], { group: "oor", order: 40 });

  // ---- Help ----------------------------------------------------------------------------------------
  registerCommand({ id: "help.shortcuts", label: () => t("keys.title", "Keyboard shortcuts"), shortcut: SHORTCUTS.help, run: openShortcutsDialog });
  registerMenuItems(MENU.help, ["help.shortcuts"], { group: "help", order: 10 });
}

registerNotesMenu();
