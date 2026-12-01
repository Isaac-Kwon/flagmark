// "Keep a copy on this device" (§7.1): PDF bytes in OPFS, falling back to IndexedDB `pdf-reviewer-pdfs`
// (Safari without a main-thread createWritable). Keyed by sha256; never leaves the device.
import type { PdfCopyStore } from "./types";

const DIR = "pdf-reviewer-copies";
const IDB_NAME = "pdf-reviewer-pdfs";
const IDB_STORE = "pdfs";
const fileKey = (sha: string) => `${sha.replace(/[^0-9a-f]/gi, "_")}.pdf`;

type DirHandle = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };
type WritableFile = FileSystemFileHandle & { createWritable?: () => Promise<FileSystemWritableFileStream> };

async function opfsDir(create: boolean): Promise<DirHandle | null> {
  const storage = navigator.storage as StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle> };
  if (!storage?.getDirectory) return null;
  try {
    const root = await storage.getDirectory();
    return (await root.getDirectoryHandle(DIR, { create })) as DirHandle;
  } catch {
    return null;
  }
}

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(IDB_STORE)) r.result.createObjectStore(IDB_STORE);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idbRun<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const r = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export class DevicePdfCopies implements PdfCopyStore {
  async put(sha256: string, blob: Blob): Promise<boolean> {
    const key = fileKey(sha256);
    try {
      const dir = await opfsDir(true);
      if (dir) {
        const fh = (await dir.getFileHandle(key, { create: true })) as WritableFile;
        const w = await fh.createWritable?.();
        if (w) {
          await w.write(blob);
          await w.close();
          return true;
        }
        await dir.removeEntry(key).catch(() => {});
      }
    } catch (err) {
      console.warn("pdf-reviewer: OPFS copy failed, using IndexedDB", err);
    }
    try {
      // ArrayBuffer, not Blob: some WebKit builds cannot persist blobs in IndexedDB.
      const bytes = await blob.arrayBuffer();
      await idbRun("readwrite", (s) => s.put({ bytes, size: blob.size, at: Date.now() }, sha256));
      return true;
    } catch (err) {
      console.warn("pdf-reviewer: could not store the PDF copy", err);
      return false;
    }
  }

  async get(sha256: string): Promise<Blob | null> {
    try {
      const dir = await opfsDir(false);
      const fh = await dir?.getFileHandle(fileKey(sha256)).catch(() => null);
      if (fh) {
        const f = await fh.getFile();
        return new Blob([await f.arrayBuffer()], { type: "application/pdf" });
      }
    } catch {
      /* try IndexedDB */
    }
    try {
      const v = (await idbRun("readonly", (s) => s.get(sha256))) as { bytes?: ArrayBuffer } | undefined;
      return v?.bytes ? new Blob([v.bytes], { type: "application/pdf" }) : null;
    } catch {
      return null;
    }
  }

  async delete(sha256: string): Promise<void> {
    try {
      await (await opfsDir(false))?.removeEntry(fileKey(sha256)).catch(() => {});
    } catch {
      /* ignore */
    }
    await idbRun("readwrite", (s) => s.delete(sha256)).catch(() => {});
  }

  async clear(): Promise<void> {
    try {
      const dir = await opfsDir(false);
      if (dir) for await (const [name] of dir.entries()) await dir.removeEntry(name).catch(() => {});
    } catch {
      /* ignore */
    }
    await idbRun("readwrite", (s) => s.clear()).catch(() => {});
  }

  async sizes(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    try {
      const dir = await opfsDir(false);
      if (dir) {
        for await (const [name, h] of dir.entries()) {
          if (h.kind !== "file") continue;
          out[name.replace(/\.pdf$/, "")] = (await (h as FileSystemFileHandle).getFile()).size;
        }
      }
    } catch {
      /* ignore */
    }
    try {
      const db = await idb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, "readonly");
          const c = tx.objectStore(IDB_STORE).openCursor();
          c.onsuccess = () => {
            const cur = c.result;
            if (!cur) return;
            out[String(cur.key)] = (cur.value as { size?: number }).size ?? 0;
            cur.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    } catch {
      /* ignore */
    }
    return out;
  }
}
