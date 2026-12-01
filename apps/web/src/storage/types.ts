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
  /** True when the notes had unexported changes at the last save (recent list marker). */
  unexported?: boolean;
}

/** Notes + document metadata storage, keyed by (PDF sha256, review id). */
export interface NotesStore {
  loadNotes(sha256: string, reviewId: string): Promise<StoredNotes | null>;
  saveNotes(sha256: string, reviewId: string, data: StoredNotes): Promise<void>;
  deleteNotes(sha256: string, reviewId: string): Promise<void>;
  getDocMeta(sha256: string): Promise<DocMeta | null>;
  putDocMeta(meta: DocMeta): Promise<void>;
  listDocMeta(): Promise<DocMeta[]>;
  /** sha256 -> number of pages with notes. */
  listNotesCounts(): Promise<Record<string, number>>;
  /** Remove notes, metadata and stored location of one document. */
  deleteDocument(sha256: string): Promise<void>;
  /** Remove every note, metadata and stored location (PDF copies are separate: PdfCopyStore). */
  clearAll(): Promise<void>;
  /** Bytes of our own records (JSON length of notes and metadata), never navigator.storage.estimate (12.2). */
  dataSize(): Promise<number>;
  /** Backend specific PDF location (FileSystemFileHandle, path) for the path-and-notes mode. */
  putLocator(sha256: string, locator: unknown): Promise<void>;
  getLocator(sha256: string): Promise<unknown | null>;
  deleteLocator(sha256: string): Promise<void>;
  clearLocators(): Promise<void>;
  close(): void;
}

/** Copies of PDF bytes kept on this device ("keep a copy" mode, 7.1): OPFS, falling back to IndexedDB. */
export interface PdfCopyStore {
  put(sha256: string, blob: Blob): Promise<boolean>;
  get(sha256: string): Promise<Blob | null>;
  delete(sha256: string): Promise<void>;
  clear(): Promise<void>;
  /** sha256 -> byte size of every stored copy. */
  sizes(): Promise<Record<string, number>>;
}

/** A PDF the app can open. `getBlob` may be lazy (e.g. file handle, path, Dropbox). */
export interface PdfHandle {
  fileName: string;
  getBlob(): Promise<Blob>;
  /** Opaque, backend specific location (file handle, path, URL). Not persisted in the session-only policy. */
  locator?: unknown;
}

/** Hints for the file picker. Ignored where the platform has no such control (Safari, Firefox, iOS). */
export interface PickOptions {
  /** A stored locator: the picker opens in the folder that holds that file (it cannot preselect the file). */
  startIn?: unknown;
}

/** Where PDFs come from (§7.1). Browser implementation: file picker, drag & drop, launchQueue. */
export interface PdfSource {
  readonly kind: string;
  /** Ask the user for a PDF. Resolves null when cancelled. Must be called from a user gesture. */
  pick(opts?: PickOptions): Promise<PdfHandle | null>;
  /** Like pick(), but several files may be chosen: a PDF plus its .synctex.gz (§10.1). Empty when cancelled. */
  pickMany(opts?: PickOptions): Promise<PdfHandle[]>;
  fromFile(file: File): PdfHandle;
  /** True when pick() can return a location that survives a reload (File System Access handle, Electron path). */
  readonly canPersistLocation: boolean;
  /** Reopen a stored location. Needs a user gesture (permission prompt). Null when it cannot be opened. */
  fromLocator(locator: unknown): Promise<PdfHandle | null>;
}
