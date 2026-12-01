// Global keyboard shortcuts and the shortcut table (§6).
// Page keys inside the editor are handled in NotesPane via the editor's onKeyDown.
import { actions } from "../app/actions";
import { doc } from "../app/state";
import { t } from "../app/i18n";
import { isDialogOpen, openDialog } from "./dialog";
import { isMac, isQuestionMark, keyName } from "./keys";

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["button", "checkbox", "radio", "file"].includes((el as HTMLInputElement).type));
}

export function openShortcutsDialog(): void {
  if (isDialogOpen()) return;
  const mod = isMac() ? "Cmd" : "Ctrl";
  const groups: Array<{ title: string; rows: Array<[string, string]> }> = [
    {
      title: t("keys.groupNotes", "Notes editor"),
      rows: [
        ["PageDown / PageUp", t("keys.page", "Notes editor: next / previous page (PDF follows)")],
        ["Alt+PageDown / Alt+PageUp", t("keys.pageNotes", "Notes editor: next / previous page that has notes")],
      ],
    },
    {
      title: t("keys.groupPdf", "PDF pane"),
      rows: [
        ["PageDown / PageUp", t("keys.pdfPage", "PDF pane: next / previous page (Notes follows)")],
        ["Q / Alt+Q", t("keys.quote", "PDF pane: quote the selected text")],
        ["A / Alt+A", t("keys.area", "PDF pane: toggle area selection mode (Esc cancels)")],
        ["Alt+G", t("keys.goto", "Go to page number")],
      ],
    },
    {
      title: t("keys.groupGeneral", "General"),
      rows: [
        [`${mod}+S`, t("keys.save", "Save the review as .md")],
        [`${mod}+Shift+E`, t("keys.copy", "Copy the review output")],
        ["Alt+U", t("keys.update", "Open the update dialog (when an update is available)")],
        ["?", t("keys.help", "Show this table (outside text fields)")],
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
  const mac = isMac();
  const mod = mac ? e.metaKey : e.ctrlKey;
  const name = keyName(e);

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
