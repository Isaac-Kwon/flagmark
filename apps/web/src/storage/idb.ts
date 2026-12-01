// IndexedDB implementation of NotesStore. DB name carries the app prefix (§12.2).
import { countNotePages, sumRecordBytes } from "./dataSize";
import type { DocMeta, NotesStore, StoredNotes } from "./types";

export const DB_NAME = "pdf-reviewer";
const DB_VERSION = 2;
const S_NOTES = "notes";
const S_DOCS = "docs";
const S_LOC = "locators";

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
          if (!db.objectStoreNames.contains(S_LOC)) db.createObjectStore(S_LOC);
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

  /** All entries of a store as [key, value] pairs. */
  private async entries(store: string): Promise<Array<[string, unknown]>> {
    const db = await this.db();
    const os = db.transaction(store).objectStore(store);
    const [keys, vals] = await Promise.all([req(os.getAllKeys()), req(os.getAll())]);
    return keys.map((k, i) => [String(k), vals[i]] as [string, unknown]);
  }

  async listNotesCounts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [k, v] of await this.entries(S_NOTES)) {
      const sha = k.split(":")[0];
      out[sha] = (out[sha] ?? 0) + countNotePages((v as StoredNotes).pages);
    }
    return out;
  }

  async deleteDocument(sha256: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([S_NOTES, S_DOCS, S_LOC], "readwrite");
    tx.objectStore(S_NOTES).delete(IDBKeyRange.bound(sha256 + ":", sha256 + ":￿"));
    tx.objectStore(S_DOCS).delete(sha256);
    tx.objectStore(S_LOC).delete(sha256);
    await txDone(tx);
  }

  async clearAll(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([S_NOTES, S_DOCS, S_LOC], "readwrite");
    for (const s of [S_NOTES, S_DOCS, S_LOC]) tx.objectStore(s).clear();
    await txDone(tx);
  }

  async dataSize(): Promise<number> {
    const [n, d] = await Promise.all([this.entries(S_NOTES), this.entries(S_DOCS)]);
    return sumRecordBytes(n) + sumRecordBytes(d);
  }

  async putLocator(sha256: string, locator: unknown): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_LOC, "readwrite");
    tx.objectStore(S_LOC).put(locator, sha256);
    await txDone(tx);
  }

  async getLocator(sha256: string): Promise<unknown | null> {
    const db = await this.db();
    return (await req(db.transaction(S_LOC).objectStore(S_LOC).get(sha256))) ?? null;
  }

  async deleteLocator(sha256: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_LOC, "readwrite");
    tx.objectStore(S_LOC).delete(sha256);
    await txDone(tx);
  }

  async clearLocators(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(S_LOC, "readwrite");
    tx.objectStore(S_LOC).clear();
    await txDone(tx);
  }

  close(): void {
    this.dbp?.then((d) => d.close()).catch(() => {});
    this.dbp = null;
  }
}
