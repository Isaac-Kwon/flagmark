// Notes pane dialogs: full view and out-of-range pages (§8).
import { useState } from "preact/hooks";
import { doc, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { actions } from "../app/actions";
import { goToPage, setNotesExternal } from "./controller";
import { openDialog } from "./dialog";
import { FullView } from "./FullView";
import { openEmailView } from "./emailView";
import { openFullViewWindow } from "../session";
import { joinNotes, outOfRangePages } from "./pure";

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
