// Storage singletons. Swap these for other backends (Electron, Dropbox) later.
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { IdbNotesStore } from "./idb";
import { BrowserPdfSource } from "./browserPdfSource";
import type { NotesStore, PdfSource } from "./types";

export * from "./types";

export const notesStore: NotesStore = new IdbNotesStore(() =>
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
