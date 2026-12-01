// Storage singletons. Swap these for other backends (Electron, Dropbox) later.
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { IdbNotesStore } from "./idb";
import { BrowserPdfSource } from "./browserPdfSource";
import { clearPending, mergePending, readPending } from "./pending";
import type { NotesStore, PdfSource, StoredNotes } from "./types";

export * from "./types";

/** IndexedDB store that first folds in a localStorage pending snapshot left by an interrupted save (§7.1). */
class PendingAwareStore extends IdbNotesStore {
  override async loadNotes(sha256: string, reviewId: string): Promise<StoredNotes | null> {
    const stored = await super.loadNotes(sha256, reviewId);
    const pending = readPending(sha256);
    if (!pending) return stored;
    const merged = mergePending(stored, pending);
    if (!merged) {
      clearPending(sha256);
      return stored;
    }
    try {
      await this.saveNotes(sha256, reviewId, merged);
      clearPending(sha256);
    } catch (err) {
      console.error("pdf-reviewer: could not persist recovered notes", err);
    }
    return merged;
  }
}

export const notesStore: NotesStore = new PendingAwareStore(() =>
  showStatus(t("storage.reload", "A new version is available. Reload to update."), "error"),
);

export const pdfSource: PdfSource = new BrowserPdfSource();

/** Ask the browser not to evict our data (§7.1). Best effort. */
export function requestPersistentStorage(): void {
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}

// TODO(C2): stash PDF bytes in OPFS right before an app reload/update and restore them after (§7.1 session-only policy).
