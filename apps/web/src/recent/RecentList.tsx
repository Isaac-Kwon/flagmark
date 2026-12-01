// Recent documents (§7.1): reopen from the stored copy / file handle, delete copies and notes, own-data size.
import { useCallback, useEffect, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { doc, showStatus } from "../app/state";
import { choiceDialog } from "../notes/dialog";
import { installDocument, openHandle, openPdfFromMenu, pickAndOpen } from "../notes/lifecycle";
import { openInNewWindow } from "../session/newWindow";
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
  hasLocator: boolean;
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
      hasLocator: (await notesStore.getLocator(meta.sha256).catch(() => null)) !== null,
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

/**
 * File ▸ Open recent. With no document open this is openEntry(); otherwise the entry opens in a new window (§5):
 * synchronously (user gesture) with its stored copy delivered when the new window asks for it, or through the
 * file chooser when no copy is stored.
 */
export function openRecent(e: Entry): void {
  if (!doc.peek()) {
    void openEntry(e);
    return;
  }
  if (e.copySize !== null) {
    const { sha256, fileName } = e.meta;
    const file = pdfCopies.get(sha256).then((b) => (b ? new File([b], fileName, { type: "application/pdf" }) : null));
    openInNewWindow(file, fileName);
    return;
  }
  showStatus(t("recent.pickAgain", "Select {name} to continue. Notes are restored when the file matches.", { name: e.meta.fileName }));
  void openPdfFromMenu();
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
    if (e.hasLocator) {
      const h = await pdfSource.fromLocator(await notesStore.getLocator(meta.sha256));
      if (h) {
        await openHandle(h);
        return;
      }
    }
  } catch (err) {
    console.error(err);
  }
  showStatus(t("recent.pickAgain", "Select {name} to continue. Notes are restored when the file matches.", { name: meta.fileName }));
  await pickAndOpen();
}

export function RecentList() {
  const [sum, setSum] = useState<Summary | null>(null);
  const refresh = useCallback(() => void loadSummary().then(setSum).catch(() => setSum(null)), []);
  useEffect(refresh, [refresh]);
  if (!sum || sum.entries.length === 0) return null;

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
    <section class="card recent" aria-labelledby="recent-title" data-testid="recent">
      <div class="card-head">
        <h2 id="recent-title" class="card-title">
          {t("recent.title", "Recent documents")}
        </h2>
      </div>
      <ul class="recent-list">
        {sum.entries.map((e) => (
          <li class="recent-item" key={e.meta.sha256} data-testid="recent-item">
            <button type="button" class="recent-open" onClick={() => void openEntry(e)}>
              <Icon name="file-text" size="lg" class="recent-icon" />
              <span class="recent-text">
                <span class="recent-name">{e.meta.fileName}</span>
                <span class="recent-meta">
                  {t("recent.pages", "{n} pages", { n: e.meta.numPages })} · {new Date(e.meta.lastOpened).toLocaleString()} ·{" "}
                  {t("recent.notesCount", "{n} pages with notes", { n: e.notePages })}
                  {e.notePages > 0 && e.meta.unexported && (
                    <span class="recent-unsaved"> · {t("recent.unsaved", "unsaved changes")}</span>
                  )}{" "}
                  ·{" "}
                  {e.copySize !== null
                    ? t("recent.copy", "copy {size}", { size: formatBytes(e.copySize) })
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
              <IconButton
                icon="trash"
                variant="danger"
                label={t("recent.deleteNotes", "Delete notes")}
                data-testid="recent-del-notes"
                onClick={() => void del(e)}
              />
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
        <button type="button" class="btn btn--ghost btn--danger btn--sm" data-testid="recent-del-all" onClick={() => void delAll()}>
          <Icon name="trash" size="sm" />
          {t("recent.deleteAll", "Delete all")}
        </button>
      </div>
    </section>
  );
}
