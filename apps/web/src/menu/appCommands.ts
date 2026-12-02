// App-level menubar commands (§2.1): File (open, open recent, SyncTeX, settings), View (theme, UI style, pane
// windows), Help (guide, LaTeX add-on, report a problem, updates, about). Pane-specific commands live next to their features (notes/menu.ts,
// pdf/menu.ts).
//
// Groups used by the built-in menus (order): File open 10, import 20, export 30, app 90 · Edit history 10, quote 20,
// find 30 · View editor 10, pdf 20, zoom 30, appearance 40, window 50 · Go page 10, notes 20, goto 30, oor 40 ·
// Help help 10, updates 20, about 30.
import { signal } from "@preact/signals";
import { doc } from "../app/state";
import { t } from "../app/i18n";
import { themeModeLabel } from "../app/ThemeToggle";
import { UI_STYLES, currentUiStyle, setUiStyle, uiStyleLabel } from "../app/uiStyle";
import { openAbout } from "../about/About";
import { bugReportUrl } from "../about/issueReport";
import { openDebugInfo } from "../debug/DebugDialog";
import { logConfig, startLogRecording, stopLogRecording } from "../debug/log";
import { openGuide } from "../onboarding/Guide";
import { openLatexAddon } from "../about/LatexAddon";
import { latexSendAvailable, openLatexSend } from "../latex/LatexSend";
import { closeDocument, openPdfFromMenu, pickFileInNewWindow } from "../notes/lifecycle";
import { updateAttention } from "../pwa/UpdateButton";
import { checkForUpdates } from "../pwa/updates";
import { listRecent, openRecent, openRecentDialog, type Entry } from "../recent/RecentList";
import { attachFromDetached, detach, detachedPane, openFullViewWindow, requestAttach, windowRole } from "../session";
import { fullViewWindowAvailable } from "../notes/FullView";
import type { PaneName } from "../session";
import { openSettings } from "../settings/SettingsDialog";
import { THEME_MODES } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";
import { attachSynctex } from "../synctex";
import { isStateOwner } from "../session/role";
import { isMobile } from "../mobile/device";
import { MENU, onMenuOpen, registerCommand, registerMenuItems, type MenuEntry } from "./registry";
import { pickFile } from "./pickFile";
import "./core";
import "../ai/menu";

const hasDoc = () => !!doc.value;

// ---- File ▸ Open recent (refreshed whenever the File menu or the submenu opens) ----------------------------
const recent = signal<Entry[] | null>(null);
const RECENT_MAX = 10;
function refreshRecent(): void {
  void listRecent()
    .then((list) => (recent.value = list.sort((a, b) => b.meta.lastOpened - a.meta.lastOpened).slice(0, RECENT_MAX)))
    .catch(() => (recent.value = []));
}

function recentEntries(): MenuEntry[] {
  const list = recent.value;
  if (!list || list.length === 0) {
    return [{ inline: true, id: "file.recent.none", label: () => t("menu.recentNone", "No recent documents"), enabled: () => false, run: () => {} }];
  }
  const open = doc.value?.sha256;
  return list.map((e) => ({
    inline: true as const,
    id: `file.recent.${e.meta.sha256}`,
    label: () => e.meta.fileName,
    // The document open in this window is not offered again.
    enabled: () => e.meta.sha256 !== open,
    run: () => openRecent(e),
  }));
}

// ---- View ▸ pane windows (§5; desktop only, §2.3) ------------------------------------------------------------
function paneLabel(p: PaneName): string {
  return p === "notes" ? t("detach.paneNotes", "Notes") : t("detach.panePdf", "PDF");
}

function detachCommand(pane: PaneName): void {
  registerCommand({
    id: pane === "pdf" ? "view.detachPdf" : "view.detachNotes",
    label: () => {
      if (windowRole.kind === "detached") return t("detach.attachTitle", "Put this pane back into the main window");
      const out = detachedPane.value;
      if (out) return t("detach.bringBack", "Bring back {pane}", { pane: paneLabel(out) });
      return pane === "notes" ? t("detach.notes", "Open Notes in a separate window") : t("detach.pdf", "Open the PDF in a separate window");
    },
    visible: () => {
      if (isMobile.value || !doc.value) return false;
      // One item for "attach" / "bring back": shown under the pane that is (or stays) in this window.
      if (windowRole.kind === "detached") return windowRole.pane === pane;
      const out = detachedPane.value;
      return out ? out === pane : true;
    },
    run: () => {
      if (windowRole.kind === "detached") attachFromDetached();
      else if (detachedPane.peek()) requestAttach();
      // window.open runs synchronously inside the menu activation (popup blockers, §5).
      else detach(pane);
    },
  });
}

let done = false;
export function registerAppCommands(): void {
  if (done) return;
  done = true;

  // ---- File ----------------------------------------------------------------------------------------
  registerCommand({ id: "file.open", label: () => t("menu.openPdf", "Open PDF…"), run: () => openPdfFromMenu() });
  registerCommand({
    id: "file.openNewWindow",
    label: () => t("menu.openPdfNewWindow", "Open PDF in new window…"),
    visible: () => !isMobile.value,
    run: pickFileInNewWindow,
  });
  // Detached / full-view windows hide these two: they act on the main window's document (no cross-window close).
  registerCommand({
    id: "file.recentDialog",
    label: () => t("menu.recentDocuments", "Recent documents…"),
    visible: () => isStateOwner() && hasDoc(),
    run: () => void openRecentDialog(),
  });
  registerCommand({
    id: "file.close",
    label: () => t("menu.closePdf", "Close PDF"),
    visible: isStateOwner,
    enabled: hasDoc,
    run: () => void closeDocument(),
  });
  registerCommand({
    id: "file.synctex",
    label: () => t("menu.addSynctex", "Add .synctex.gz…"),
    enabled: hasDoc,
    run: () =>
      pickFile(".gz,.synctex").then((f) => {
        if (f) void attachSynctex(f);
      }),
  });
  registerCommand({ id: "file.settings", label: () => t("menu.settings", "Settings…"), badge: () => updateAttention.value, run: () => openSettings() });
  registerMenuItems(MENU.file, ["file.open", "file.openNewWindow", { submenu: "file.recent", label: () => t("menu.openRecent", "Open recent") }], { group: "open", order: 10 });
  registerMenuItems("file.recent", recentEntries);
  registerMenuItems(MENU.file, ["file.recentDialog"], { group: "open", order: 12 });
  registerMenuItems(MENU.file, ["file.close"], { group: "open", order: 15 });
  registerMenuItems(MENU.file, ["file.synctex"], { group: "import", order: 21 });
  // Desktop app only (§10.8): the review into the LaTeX sources of the open PDF (comments file or % blocks).
  registerCommand({
    id: "file.latexSend",
    label: () => t("menu.latexSend", "Send to LaTeX sources…"),
    visible: () => latexSendAvailable() && isStateOwner(),
    enabled: hasDoc,
    run: () => openLatexSend(),
  });
  registerMenuItems(MENU.file, ["file.latexSend"], { group: "export", order: 39 });
  registerMenuItems(MENU.file, ["file.settings"], { group: "app", order: 90 });
  onMenuOpen(MENU.file, refreshRecent);
  onMenuOpen("file.recent", refreshRecent);

  // ---- View ----------------------------------------------------------------------------------------
  for (const mode of THEME_MODES) {
    registerCommand({
      id: `view.theme.${mode}`,
      label: () => themeModeLabel(mode),
      kind: "radio",
      checked: () => settings.value.theme === mode,
      run: () => updateSettings({ theme: mode }),
    });
  }
  for (const style of UI_STYLES) {
    registerCommand({
      id: `view.uiStyle.${style}`,
      label: () => uiStyleLabel(style),
      kind: "radio",
      checked: () => currentUiStyle() === style,
      run: () => setUiStyle(style),
    });
  }
  registerMenuItems("view.theme", THEME_MODES.map((m) => `view.theme.${m}`));
  registerMenuItems("view.uiStyle", UI_STYLES.map((s) => `view.uiStyle.${s}`));
  registerMenuItems(
    MENU.view,
    [
      { submenu: "view.theme", label: () => t("menu.theme", "Theme") },
      { submenu: "view.uiStyle", label: () => t("menu.uiStyle", "UI style") },
    ],
    { group: "appearance", order: 40 },
  );
  detachCommand("pdf");
  detachCommand("notes");
  // Full view (§8) in its own window: a read-only mirror of this session (desktop only, like pane windows).
  registerCommand({
    id: "view.fullViewWindow",
    label: () => t("menu.fullViewWindow", "Full view in a new window"),
    visible: fullViewWindowAvailable,
    // window.open runs synchronously inside the menu activation (popup blockers, §5); focuses an open one.
    run: openFullViewWindow,
  });
  registerMenuItems(MENU.view, ["view.detachPdf", "view.detachNotes", "view.fullViewWindow"], { group: "window", order: 50 });

  // ---- Help ----------------------------------------------------------------------------------------
  registerCommand({ id: "help.guide", label: () => t("menu.guide", "Quick guide"), run: () => openGuide() });
  // Opens the update modal and checks now; the modal shows the result (never a bar or toast).
  registerCommand({
    id: "help.updates",
    label: () => t("menu.checkUpdates", "Check for updates…"),
    badge: () => updateAttention.value,
    run: () => void checkForUpdates(),
  });
  registerCommand({ id: "help.about", label: () => t("menu.about", "About PDF Reviewer"), run: () => openAbout() });
  registerCommand({ id: "help.latex", label: () => t("menu.latexAddon", "LaTeX add-on…"), run: () => openLatexAddon() });
  registerMenuItems(MENU.help, ["help.guide"], { group: "help", order: 11 });
  registerMenuItems(MENU.help, ["help.latex"], { group: "help", order: 12 });
  registerCommand({
    id: "help.reportIssue",
    label: () => t("menu.reportIssue", "Report a problem…"),
    run: () => {
      window.open(bugReportUrl(), "_blank", "noopener,noreferrer");
    },
  });
  registerMenuItems(MENU.help, ["help.reportIssue"], { group: "help", order: 13 });
  registerMenuItems(MENU.help, ["help.updates"], { group: "updates", order: 20 });
  registerCommand({ id: "help.debug", label: () => t("menu.debugInfo", "Debug information…"), run: () => openDebugInfo() });
  registerCommand({
    id: "help.debugRecord",
    label: () => t("menu.debugRecord", "Record debug log"),
    kind: "checkbox",
    checked: () => logConfig.value.recording,
    // Starting keeps the level chosen in the Debug information dialog.
    run: () => (logConfig.value.recording ? stopLogRecording() : startLogRecording()),
  });
  registerMenuItems(MENU.help, ["help.debugRecord"], { group: "about", order: 28 });
  registerMenuItems(MENU.help, ["help.debug"], { group: "about", order: 29 });
  registerMenuItems(MENU.help, ["help.about"], { group: "about", order: 30 });
}

registerAppCommands();
