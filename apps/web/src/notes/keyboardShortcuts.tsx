// Global keyboard shortcuts and the shortcut table (§6).
// Page keys inside the editor are handled in NotesPane via the editor's onKeyDown.
import { actions } from "../app/actions";
import { doc } from "../app/state";
import { t } from "../app/i18n";
import { isDialogOpen, openDialog } from "./dialog";
import { isMac, isQuestionMark, keyName } from "./keys";
import { formatShortcut } from "../menu/registry";
import { SHORTCUTS } from "../menu/shortcuts";
import { UI_SCALE_KEYS } from "../app/uiScaleKeys";
import { coarsePointer } from "../mobile/device";
import { windowRole } from "../session/role";
import { aiConfigured } from "../ai/store";
import { can, startAsk, startPolish } from "../ai/entry";
import { canToggleAiPanel } from "../ai/menu";
import { toggleAiPanel } from "../ai/panel/panelState";
import { focusAdjacentPane } from "../app/paneFocus";
import { getEditor, getOverallEditor } from "./controller";
import { insertTag } from "./FormatToolbar";
import { tagList } from "./tagStore";

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["button", "checkbox", "radio", "file"].includes((el as HTMLInputElement).type));
}

export function openShortcutsDialog(): void {
  if (isDialogOpen()) return;
  // Same specs as the menubar items (menu/shortcuts.ts), so the table and the menus always agree.
  const mac = isMac();
  const k = (...specs: string[]) => specs.map((s) => formatShortcut(s, mac)).join(" / ");
  const groups: Array<{ title: string; rows: Array<[string, string]> }> = [
    {
      title: t("keys.groupNotes", "Notes editor"),
      rows: [
        [k(SHORTCUTS.nextPage, SHORTCUTS.prevPage), t("keys.page", "Notes editor: next / previous page (PDF follows)")],
        [k(SHORTCUTS.nextNotes, SHORTCUTS.prevNotes), t("keys.pageNotes", "Notes editor: next / previous page that has notes")],
        [k(SHORTCUTS.undo, SHORTCUTS.redo), t("keys.undo", "Undo / redo")],
        [k(SHORTCUTS.bold, SHORTCUTS.italic, SHORTCUTS.strike), t("keys.formatText", "Bold / italic / strikethrough (toggle)")],
        [k(SHORTCUTS.code), t("keys.formatCode", "Inline code (toggle)")],
        [k(SHORTCUTS.bullet, SHORTCUTS.numbered, SHORTCUTS.task), t("keys.formatList2", "Bulleted / numbered list / checklist (toggle)")],
        [k(SHORTCUTS.quoteBlock), t("keys.formatBlockquote", "Block quote (toggle > at line start)")],
        [k(SHORTCUTS.check), t("keys.check", "Check / uncheck a checklist item")],
        ["Tab / Shift+Tab", t("keys.indent", "Indent / outdent (Esc then Tab moves focus)")],
        [`${k(SHORTCUTS.tag)}…9 / ${k(SHORTCUTS.tagAlt)}…9`, t("keys.tag", "Insert review tag 1–9 (order in Settings ▸ Tags)")],
      ],
    },
    {
      title: t("keys.groupPdf", "PDF pane"),
      rows: [
        [k(SHORTCUTS.nextPage, SHORTCUTS.prevPage), t("keys.pdfPage", "PDF pane: next / previous page (Notes follows)")],
        [k(SHORTCUTS.quote, SHORTCUTS.quoteAlt), t("keys.quote", "PDF pane: quote the selected text")],
        [k(SHORTCUTS.area, SHORTCUTS.areaAlt), t("keys.area", "PDF pane: toggle area selection mode (Esc cancels)")],
        [k(SHORTCUTS.gotoPage), t("keys.goto", "Go to page number")],
      ],
    },
    ...(aiConfigured.peek()
      ? [
          {
            title: t("keys.groupAi", "AI"),
            rows: [
              [k(SHORTCUTS.aiPolish), t("keys.aiPolish", "Polish the comment at the cursor (result in the AI panel)")],
              [k(SHORTCUTS.aiAsk), t("keys.aiAsk", "Ask about the quote at the cursor")],
              [k(SHORTCUTS.aiPanel), t("keys.aiPanel", "Show / hide the AI panel")],
            ] as Array<[string, string]>,
          },
        ]
      : []),
    {
      title: t("keys.groupGeneral", "General"),
      rows: [
        [k(SHORTCUTS.save), t("keys.save", "Save the review as .md")],
        [k(SHORTCUTS.copy), t("keys.copy", "Copy the review output")],
        [k(SHORTCUTS.update), t("keys.update", "Open the update dialog (when an update is available)")],
        ...(coarsePointer.peek()
          ? []
          : ([
              [k(UI_SCALE_KEYS.larger, UI_SCALE_KEYS.smaller), t("keys.uiScale", "Larger / smaller interface (Settings ▸ Appearance ▸ Interface size)")],
              [k(UI_SCALE_KEYS.reset), t("keys.uiScaleReset", "Interface size back to 100%")],
            ] as Array<[string, string]>)),
        [k(SHORTCUTS.help), t("keys.help", "Show this table (outside text fields)")],
        [mac ? k(SHORTCUTS.menubar) : `${k(SHORTCUTS.menubar)} / Alt`, t("keys.menubar", "Focus the menu bar (arrow keys move, Enter opens, Esc returns)")],
        [k(SHORTCUTS.paneLeft, SHORTCUTS.paneRight), t("keys.pane", "Move to the pane on the left / right (PDF, notes, full view)")],
        [k(SHORTCUTS.paneUp, SHORTCUTS.paneDown), t("keys.paneOverall", "Move between the overall comment and the page notes (when Notes is split)")],
        ["Esc", t("keys.esc", "Close a dialog")],
      ],
    },
  ];
  void openDialog<void>(
    t("keys.title", "Keyboard shortcuts"),
    (close) => (
      <>
        {groups.map((g) => (
          <section class="keys-group" key={g.title}>
            <h3>{g.title}</h3>
            <table class="dlg-table keys-table">
              <tbody>
                {g.rows.map(([k, d]) => (
                  <tr key={k + d}>
                    <th scope="row">
                      {k.split(" / ").map((one, i) => (
                        <>
                          {i > 0 && <span class="keys-or">/</span>}
                          <kbd>{one}</kbd>
                        </>
                      ))}
                    </th>
                    <td>{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        <p class="dlg-note" style={{ marginTop: "var(--space-3)" }}>
          {t("keys.macNote", "Mac laptops: Fn+Up/Down = PageUp/PageDown, Fn+Option+Up/Down = Alt+PageUp/PageDown.")}
        </p>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" data-autofocus onClick={() => close(null)}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    ),
    { medium: true },
  );
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return;
  // The full-view window is a read-only mirror: exporting there would fork the export history (§5).
  if (windowRole.kind === "viewer") return;
  const mac = isMac();
  const mod = mac ? e.metaKey : e.ctrlKey;
  const name = keyName(e);

  // Ctrl+Alt+Left / Right: focus the pane on that side (Ctrl+Left / Right stay word moves in the editor).
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    if (isDialogOpen()) return;
    if (focusAdjacentPane(e.key === "ArrowLeft" ? -1 : 1)) e.preventDefault();
    return;
  }
  // Ctrl+Alt+Up / Down: the overall comment editor / the page notes editor (Notes split in two).
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    if (isDialogOpen()) return;
    const target = e.key === "ArrowUp" ? getOverallEditor() : getOverallEditor() && getEditor();
    if (!target) return;
    e.preventDefault();
    target.focus();
    return;
  }
  // Mod+1-9 / Alt+1-9: insert review tag N at the notes cursor (from the notes editor or a non-text control).
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (digit && !e.shiftKey && !e.isComposing && ((mod && !e.altKey && !(mac ? e.ctrlKey : e.metaKey)) || (e.altKey && !e.ctrlKey && !e.metaKey))) {
    if (!doc.peek() || isDialogOpen()) return;
    if (isEditableTarget(e.target) && !(e.target as HTMLElement).closest(".notes")) return;
    const tag = tagList.peek().filter((x) => x.label.trim())[Number(digit[1]) - 1];
    if (!tag) return;
    e.preventDefault();
    void insertTag(tag.label.trim());
    return;
  }

  if (mod && !e.altKey && !e.shiftKey && name === "s") {
    if (!doc.peek()) return;
    e.preventDefault();
    void actions.saveOutput();
    return;
  }
  if (mod && !e.altKey && e.shiftKey && name === "e") {
    if (!doc.peek()) return;
    e.preventDefault();
    void actions.copyOutput();
    return;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && name === "g") {
    if (!doc.peek()) return;
    e.preventDefault();
    actions.promptGotoPage();
    return;
  }
  // AI (Alt+P polish, Alt+K ask, Alt+I AI panel): only while AI is set up; never in the AI panel window.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing && (name === "p" || name === "k" || name === "i")) {
    if (windowRole.kind === "ai" || !aiConfigured.peek() || isDialogOpen()) return;
    e.preventDefault();
    if (name === "p") {
      if (can.polish()) startPolish();
    } else if (name === "k") {
      if (can.ask()) startAsk();
    } else if (canToggleAiPanel()) toggleAiPanel();
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.isComposing && isQuestionMark(e) && !isEditableTarget(e.target)) {
    e.preventDefault();
    openShortcutsDialog();
  }
}

let installed = false;
export function installKeyboard(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("keydown", onKeyDown);
}
