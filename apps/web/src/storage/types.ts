// Storage interfaces (§7.1). The app talks only to these so Electron / Dropbox backends can replace them later.
import type { HistoryEntry } from "@pdf-reviewer/core";

/** Persisted notes for one review of one PDF. */
export interface StoredNotes {
  /** 1-based page -> markdown. Blank notes are not stored. */
  pages: Record<number, string>;
  history: HistoryEntry[];
  updatedAt: number;
}

/** Per-document metadata (recent documents list, last position). */
export interface DocMeta {
  sha256: string;
  fileName: string;
  numPages: number;
  lastPage: number;
  lastOpened: number;
}

/** Notes + document metadata storage, keyed by (PDF sha256, review id). */
export interface NotesStore {
  loadNotes(sha256: string, reviewId: string): Promise<StoredNotes | null>;
  saveNotes(sha256: string, reviewId: string, data: StoredNotes): Promise<void>;
  deleteNotes(sha256: string, reviewId: string): Promise<void>;
  getDocMeta(sha256: string): Promise<DocMeta | null>;
  putDocMeta(meta: DocMeta): Promise<void>;
  listDocMeta(): Promise<DocMeta[]>;
  close(): void;
}

/** A PDF the app can open. `getBlob` may be lazy (e.g. file handle, path, Dropbox). */
export interface PdfHandle {
  fileName: string;
  getBlob(): Promise<Blob>;
  /** Opaque, backend specific location (file handle, path, URL). Not persisted in the session-only policy. */
  locator?: unknown;
}

/** Where PDFs come from (§7.1). Browser implementation: file picker, drag & drop, launchQueue. */
export interface PdfSource {
  readonly kind: string;
  /** Ask the user for a PDF. Resolves null when cancelled. Must be called from a user gesture. */
  pick(): Promise<PdfHandle | null>;
  fromFile(file: File): PdfHandle;
}
