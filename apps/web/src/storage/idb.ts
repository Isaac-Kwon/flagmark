// IndexedDB implementation of NotesStore. DB name carries the app prefix (§12.2).
import type { DocMeta, NotesStore, StoredNotes } from "./types";

export const DB_NAME = "pdf-reviewer";
const DB_VERSION = 1;
const S_NOTES = "notes";
const S_DOCS = "docs";

const noteKey = (sha256: string, reviewId: string) => `${sha256}:${reviewId}`;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error("transaction aborted"));
  });
}

export class IdbNotesStore implements NotesStore {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private onVersionChange?: () => void) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const open = indexedDB.open(DB_NAME, DB_VERSION);
        open.onupgradeneeded = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(S_NOTES)) db.createObjectStore(S_NOTES);
          if (!db.objectStoreNames.contains(S_DOCS)) db.createObjectStore(S_DOCS, { keyPath: "sha256" });
        };
        open.onsuccess = () => {
          const db = open.result;
          // A newer tab upgrades the schema: close so it is not blocked, and tell the user (§7.1).
          db.onversionchange = () => {
            db.close();
            this.dbp = null;
            this.onVersionChange?.();
          };
          resolve(db);
        };
        open.onerror = () => {
          this.dbp = null;
          reject(open.error);
        };
      });
    }
    return this.dbp;
  }

  async loadNotes(sha256: string, reviewId: string): Promise<StoredNotes | null> {
    const db = await this.db();
    const v = await req(db.transaction(S_NOTES).objectStore(S_NOTES).get(noteKey(sha256, reviewId)));
    return (v as StoredNotes | undefined) ?? null;
  }

  async saveNotes(sha256: string, reviewId: string, data: StoredNotes): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_NOTES, "readwrite");
    tx.objectStore(S_NOTES).put(data, noteKey(sha256, reviewId));
    await txDone(tx);
  }

  async deleteNotes(sha256: string, reviewId: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_NOTES, "readwrite");
    tx.objectStore(S_NOTES).delete(noteKey(sha256, reviewId));
    await txDone(tx);
  }

  async getDocMeta(sha256: string): Promise<DocMeta | null> {
    const db = await this.db();
    const v = await req(db.transaction(S_DOCS).objectStore(S_DOCS).get(sha256));
    return (v as DocMeta | undefined) ?? null;
  }

  async putDocMeta(meta: DocMeta): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_DOCS, "readwrite");
    tx.objectStore(S_DOCS).put(meta);
    await txDone(tx);
  }

  async listDocMeta(): Promise<DocMeta[]> {
    const db = await this.db();
    const all = await req(db.transaction(S_DOCS).objectStore(S_DOCS).getAll());
    return (all as DocMeta[]).sort((a, b) => b.lastOpened - a.lastOpened);
  }

  close(): void {
    this.dbp?.then((d) => d.close()).catch(() => {});
    this.dbp = null;
  }
}
