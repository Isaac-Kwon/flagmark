// Notes pane dialogs: full view, out-of-range pages (§8) and deleting notes.
import { useState } from "preact/hooks";
import { OVERALL_NOTE } from "@pdf-reviewer/core";
import { currentPage, doc, notes, notesReadOnly, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { actions } from "../app/actions";
import { goToPage, setNotesExternal } from "./controller";
import { choiceDialog, openDialog } from "./dialog";
import { flush } from "./persistence";
import { FullView } from "./FullView";
import { openEmailView } from "./emailView";
import { openFullViewWindow } from "../session";
import { deleteNotes, isBlank, joinNotes, outOfRangePages } from "./pure";
import type { DeleteNotesScope } from "./pure";

/**
 * Read-only view of exactly what copy/save would output (§8), Markdown or Formatted (FullView.tsx). Does not touch
 * the export history. "Go to page" closes the dialog and switches the page.
 */
export function openFullView(): void {
  void openDialog<void>(
    t("full.title", "Full view"),
    (close) => (
      <>
        <FullView
          variant="dialog"
          onGoTo={(p) => {
            close(null);
            void goToPage(p);
          }}
          onNewWindow={() => {
            close(null);
            // Still inside the click: window.open is not blocked (§5).
            openFullViewWindow();
          }}
        />
        <div class="dlg-actions">
          <button
            type="button"
            class="btn"
            data-testid="full-email"
            onClick={() => {
              close(null);
              openEmailView();
            }}
          >
            {t("menu.emailView", "Email version…")}
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => {
              close(null);
              void actions.copyOutput();
            }}
          >
            {t("notes.copy", "Copy")}
          </button>
          <button type="button" class="btn btn--primary" onClick={() => close(null)}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    ),
    { wide: true },
  );
}

function OutOfRangeItem(props: { page: number; numPages: number }) {
  const { page, numPages } = props;
  const [target, setTarget] = useState("");
  const text = notes.value.get(page) ?? "";

  const edit = (v: string) => {
    const m = new Map(notes.peek());
    if (v === "") m.delete(page);
    else m.set(page, v);
    setNotesExternal(m);
  };
  const del = () => {
    const m = new Map(notes.peek());
    m.delete(page);
    setNotesExternal(m);
  };
  const move = () => {
    const n = Number(target);
    if (!Number.isInteger(n) || n < 1 || n > numPages) {
      showStatus(t("oor.badTarget", "Enter a page number from 1 to {n}.", { n: numPages }), "error");
      return;
    }
    const m = new Map(notes.peek());
    m.set(n, joinNotes(m.get(n) ?? "", text));
    m.delete(page);
    setNotesExternal(m);
  };

  return (
    <section class="oor-item">
      <h3>{t("oor.page", "Page {p}", { p: page })}</h3>
      <textarea
        class="oor-text"
        value={text}
        aria-label={t("oor.noteLabel", "Note for page {p}", { p: page })}
        onInput={(e) => edit((e.currentTarget as HTMLTextAreaElement).value)}
      />
      <div class="oor-actions">
        <label>
          {t("oor.moveTo", "Move to page")}{" "}
          <input
            type="number"
            min={1}
            max={numPages}
            value={target}
            class="oor-target"
            onInput={(e) => setTarget((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <button type="button" class="btn" onClick={move}>
          {t("oor.move", "Move")}
        </button>
        <button type="button" class="btn btn--danger" onClick={del}>
          {t("oor.delete", "Delete")}
        </button>
      </div>
    </section>
  );
}

function OutOfRangeList(props: { close: () => void }) {
  const numPages = doc.value?.numPages ?? 0;
  const pages = outOfRangePages(notes.value, numPages);
  return (
    <>
      <p class="dlg-note">
        {t("oor.intro", "These notes belong to pages beyond this PDF's {n} pages. They are kept and included in the output.", { n: numPages })}
      </p>
      {pages.length === 0 && <p>{t("oor.none", "No out-of-range notes left.")}</p>}
      {pages.map((p) => (
        <OutOfRangeItem key={p} page={p} numPages={numPages} />
      ))}
      <div class="dlg-actions">
        <button type="button" class="btn btn--primary" data-autofocus onClick={props.close}>
          {t("common.close", "Close")}
        </button>
      </div>
    </>
  );
}

export function openOutOfRange(): void {
  void openDialog<void>(t("oor.title", "Out-of-range pages"), (close) => <OutOfRangeList close={() => close(null)} />, { wide: true });
}

/**
 * Notes pane Delete button / Edit menu: delete the notes of the shown page, of every page (the overall comment is
 * kept), or of every page and the overall comment. Asks first; the export history is kept.
 */
export async function openDeleteNotes(): Promise<void> {
  const d = doc.peek();
  if (!d || notesReadOnly.peek()) return;
  const page = currentPage.peek().page;
  const m = notes.peek();
  const pageCount = [...m].filter(([p, text]) => p !== OVERALL_NOTE && !isBlank(text)).length;
  const hasPage = !isBlank(m.get(page));
  const hasOverall = !isBlank(m.get(OVERALL_NOTE));
  if (pageCount === 0 && !hasOverall) {
    showStatus(t("deleteNotes.none", "There are no notes to delete."));
    return;
  }
  const choice = await choiceDialog<DeleteNotesScope | "cancel">({
    title: t("deleteNotes.title", "Delete notes?"),
    message: (
      <>
        <p>
          {hasOverall
            ? t("deleteNotes.summaryOverall", "{n} page(s) have notes, and there is an overall comment.", { n: pageCount })
            : t("deleteNotes.summary", "{n} page(s) have notes.", { n: pageCount })}
        </p>
        <p>{t("deleteNotes.warn", "This cannot be undone. Save the review first if you may need it.")}</p>
      </>
    ),
    buttons: [
      { id: "page", label: t("deleteNotes.page", "This page only ({p}p)", { p: page }), disabled: !hasPage },
      { id: "pages", label: t("deleteNotes.pages", "All pages"), disabled: pageCount === 0 },
      {
        id: "everything",
        label: t("deleteNotes.everything", "All pages and the overall comment"),
        disabled: !hasOverall,
      },
      { id: "cancel", label: t("common.cancel", "Cancel"), primary: true },
    ],
  });
  if (choice !== "page" && choice !== "pages" && choice !== "everything") return;
  // The document may have changed, or turned read-only, while the dialog was open.
  if (doc.peek()?.sha256 !== d.sha256 || notesReadOnly.peek()) return;
  setNotesExternal(deleteNotes(notes.peek(), choice, page, OVERALL_NOTE));
  void flush();
  showStatus(
    choice === "page"
      ? t("deleteNotes.donePage", "Deleted the notes of page {p}.", { p: page })
      : choice === "pages"
        ? t("deleteNotes.donePages", "Deleted the notes of all pages.")
        : t("deleteNotes.doneEverything", "Deleted all notes and the overall comment."),
  );
}
