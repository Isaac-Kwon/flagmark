// Recent documents (§7.1): reopen from the stored copy / file handle, delete copies and notes, own-data size.
import { useCallback, useEffect, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { doc, showStatus } from "../app/state";
import { choiceDialog, openDialog } from "../notes/dialog";
import { installDocument, openHandle, pickAndOpen } from "../notes/lifecycle";
import { formatBytes } from "../pwa/manifest";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { notesStore, pdfCopies, pdfSource } from "../storage";
import type { DocMeta } from "../storage";
import { appSizeBytes } from "./appSize";

export interface Entry {
  meta: DocMeta;
  notePages: number;
  copySize: number | null;
  /** Stored file location ("path and notes only"), read up front so reopening keeps the click's user activation. */
  locator: unknown | null;
}
interface Summary {
  entries: Entry[];
  notesBytes: number;
  copiesBytes: number;
  appBytes: number | null;
}

async function toEntries(metas: DocMeta[], counts: Record<string, number>, copies: Record<string, number>): Promise<Entry[]> {
  return Promise.all(
    metas.map(async (meta) => ({
      meta,
      notePages: counts[meta.sha256] ?? 0,
      copySize: copies[meta.sha256] ?? null,
      locator: await notesStore.getLocator(meta.sha256).catch(() => null),
    })),
  );
}

/** Recent documents (File ▸ Open recent). */
export async function listRecent(): Promise<Entry[]> {
  const [metas, counts, copies] = await Promise.all([notesStore.listDocMeta(), notesStore.listNotesCounts(), pdfCopies.sizes()]);
  return toEntries(metas, counts, copies);
}

async function loadSummary(): Promise<Summary> {
  const [metas, counts, copies, notesBytes, appBytes] = await Promise.all([
    notesStore.listDocMeta(),
    notesStore.listNotesCounts(),
    pdfCopies.sizes(),
    notesStore.dataSize(),
    appSizeBytes(),
  ]);
  const entries = await toEntries(metas, counts, copies);
  const copiesBytes = Object.values(copies).reduce((a, b) => a + b, 0);
  return { entries, notesBytes, copiesBytes, appBytes };
}

/** File ▸ Open recent: replaces the document open in this window (§5). */
export function openRecent(e: Entry): void {
  void openEntry(e);
}

/** Reopen a listed document: stored copy, else stored file handle, else ask for the file again. */
async function openEntry(e: Entry): Promise<void> {
  const { meta } = e;
  try {
    if (e.copySize !== null) {
      const blob = await pdfCopies.get(meta.sha256);
      if (blob) {
        await installDocument({ blob, fileName: meta.fileName, sha256: meta.sha256 });
        return;
      }
    }
    if (e.locator !== null) {
      const h = await pdfSource.fromLocator(e.locator);
      if (h) {
        await openHandle(h);
        return;
      }
    }
  } catch (err) {
    console.error(err);
  }
  showStatus(t("recent.pickAgain", "Select {name} to continue. Notes are restored when the file matches.", { name: meta.fileName }));
  // Chromium: the picker opens in the folder the file was last opened from (a picker cannot preselect a file).
  await pickAndOpen({ startIn: e.locator ?? undefined });
}

/** File ▸ Recent documents…: the same list in a dialog while a document is open (current one marked). */
export function openRecentDialog(): Promise<null | true> {
  return openDialog<true>(
    t("recent.title", "Recent documents"),
    (close) => <RecentList dialog={{ close: () => close(true) }} />,
    { medium: true },
  );
}

export function RecentList({ dialog }: { dialog?: { close: () => void } } = {}) {
  const current = dialog ? doc.value?.sha256 : undefined;
  const [sum, setSum] = useState<Summary | null>(null);
  const refresh = useCallback(() => void loadSummary().then(setSum).catch(() => setSum(null)), []);
  useEffect(refresh, [refresh]);
  if (!sum) return null;
  if (sum.entries.length === 0) return dialog ? <PickFooter dialog={dialog} /> : null;
  const pick = (e: Entry) => {
    if (!dialog) return void openEntry(e);
    dialog.close();
    if (e.meta.sha256 !== current) void openEntry(e);
  };
  // Up/Down move between entries (the dialog's Tab trap and Esc stay as they are).
  const onListKey = (ev: KeyboardEvent) => {
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const btns = [...(ev.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".recent-open")];
    const i = btns.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    ev.preventDefault();
    btns[Math.max(0, Math.min(btns.length - 1, i + (ev.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const del = async (e: Entry) => {
    const c = await choiceDialog({
      title: t("recent.deleteTitle", "Delete notes?"),
      message: <p>{t("recent.deleteMsg", "Delete the notes of {name}, including its stored PDF copy? This cannot be undone.", { name: e.meta.fileName })}</p>,
      buttons: [
        { id: "delete", label: t("recent.deleteNotes", "Delete notes") },
        { id: "cancel", label: t("common.cancel", "Cancel"), primary: true },
      ],
    });
    if (c !== "delete") return;
    await notesStore.deleteDocument(e.meta.sha256);
    await pdfCopies.delete(e.meta.sha256);
    refresh();
  };
  const delCopy = async (e: Entry) => {
    await pdfCopies.delete(e.meta.sha256);
    refresh();
  };
  const delAll = async () => {
    const c = await choiceDialog({
      title: t("recent.deleteAllTitle", "Delete everything?"),
      message: <p>{t("recent.deleteAllMsg", "Delete all notes and stored PDF copies on this device? This cannot be undone.")}</p>,
      buttons: [
        { id: "delete", label: t("recent.deleteAll", "Delete all") },
        { id: "cancel", label: t("common.cancel", "Cancel"), primary: true },
      ],
    });
    if (c !== "delete") return;
    await notesStore.clearAll();
    await pdfCopies.clear();
    refresh();
  };

  return (
    <section class={dialog ? "recent recent--dialog" : "card recent"} aria-labelledby="recent-title" data-testid="recent">
      {!dialog && (
        <div class="card-head">
          <h2 id="recent-title" class="card-title">
            {t("recent.title", "Recent documents")}
          </h2>
        </div>
      )}
      <ul class="recent-list" onKeyDown={onListKey}>
        {sum.entries.map((e) => (
          <li class="recent-item" key={e.meta.sha256} data-testid="recent-item" data-current={e.meta.sha256 === current ? "" : undefined}>
            <button type="button" class="recent-open" onClick={() => pick(e)} aria-current={e.meta.sha256 === current ? "true" : undefined}>
              <Icon name="file-text" size="lg" class="recent-icon" />
              <span class="recent-text">
                <span class="recent-name">
                  {e.meta.fileName}
                  {e.meta.sha256 === current && <span class="recent-current"> · {t("recent.current", "open now")}</span>}
                </span>
                <span class="recent-meta">
                  {t("recent.pages", "{n} pages", { n: e.meta.numPages })} · {new Date(e.meta.lastOpened).toLocaleString()} ·{" "}
                  {t("recent.notesCount", "{n} pages with notes", { n: e.notePages })}
                  {e.notePages > 0 && e.meta.unexported && (
                    <span class="recent-unsaved"> · {t("recent.unsaved", "unsaved changes")}</span>
                  )}{" "}
                  ·{" "}
                  {e.copySize !== null
                    ? t("recent.copy", "copy {size}", { size: formatBytes(e.copySize) })
                    : e.locator !== null
                      ? t("recent.linked", "opens the original file")
                      : t("recent.noCopy", "pick the file again")}
                </span>
              </span>
            </button>
            <span class="recent-actions">
              {e.copySize !== null && (
                <IconButton
                  icon="file-minus"
                  label={t("recent.deleteCopy", "Delete PDF copy")}
                  data-testid="recent-del-copy"
                  onClick={() => void delCopy(e)}
                />
              )}
              {e.meta.sha256 !== current && (
              <IconButton
                icon="trash"
                variant="danger"
                label={t("recent.deleteNotes", "Delete notes")}
                data-testid="recent-del-notes"
                onClick={() => void del(e)}
              />
              )}
            </span>
          </li>
        ))}
      </ul>
      <div class="card-foot recent-foot">
        <span data-testid="recent-size">
          {t("recent.userData", "Your data: notes {notes}, PDF copies {copies}", {
            notes: formatBytes(sum.notesBytes),
            copies: formatBytes(sum.copiesBytes),
          })}
          {" · "}
          {t("recent.appSize", "App files: {size}", { size: sum.appBytes === null ? "-" : formatBytes(sum.appBytes) })}
        </span>
        <span class="tb-spacer" />
        {dialog && <OpenButton dialog={dialog} />}
        {!dialog && (
          <button type="button" class="btn btn--ghost btn--danger btn--sm" data-testid="recent-del-all" onClick={() => void delAll()}>
            <Icon name="trash" size="sm" />
            {t("recent.deleteAll", "Delete all")}
          </button>
        )}
      </div>
    </section>
  );
}

function OpenButton({ dialog }: { dialog: { close: () => void } }) {
  return (
    <button
      type="button"
      class="btn btn--sm"
      data-testid="recent-open-pdf"
      onClick={() => {
        // The picker needs the user gesture, so it is requested synchronously before the dialog goes away.
        const p = pickAndOpen();
        dialog.close();
        void p;
      }}
    >
      <Icon name="file-up" size="sm" />
      {t("menu.openPdf", "Open PDF…")}
    </button>
  );
}

function PickFooter({ dialog }: { dialog: { close: () => void } }) {
  return (
    <div class="recent--dialog">
      <p>{t("recent.empty", "No documents yet.")}</p>
      <div class="card-foot recent-foot">
        <span class="tb-spacer" />
        <OpenButton dialog={dialog} />
      </div>
    </div>
  );
}
