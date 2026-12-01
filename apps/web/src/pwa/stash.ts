// Session-only PDF policy (§7.1): the PDF lives in memory only. Right before an app reload for an update it is
// stashed in OPFS (IndexedDB "pdf-reviewer-app"/"stash" as fallback), restored after the reload, then deleted.
// The per-tab marker lives in sessionStorage, which survives a reload of the same tab but not other tabs.
import { inTx, req } from "./appdb";

const DIR = "pdf-reviewer-stash";
const MARK = "pdf-reviewer:update-restore";
/** Stashes older than this are leftovers (crashed reload, closed tab) and are deleted. */
const MAX_AGE_MS = 24 * 3600 * 1000;

export interface StashInfo {
  sessionId: string;
  fileName: string;
  sha256: string;
  page: number;
  where: "opfs" | "idb";
  at: number;
}

const fileKey = (sessionId: string) => `${sessionId.replace(/[^\w-]/g, "_")}.pdf`;

async function opfsDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const storage = navigator.storage as StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle> };
  if (!storage?.getDirectory) return null;
  const root = await storage.getDirectory();
  try {
    return await root.getDirectoryHandle(DIR, { create });
  } catch {
    return null;
  }
}

async function writeOpfs(key: string, blob: Blob): Promise<boolean> {
  try {
    const dir = await opfsDir(true);
    if (!dir) return false;
    const fh = await dir.getFileHandle(key, { create: true });
    const w = await (fh as FileSystemFileHandle & { createWritable?: () => Promise<FileSystemWritableFileStream> }).createWritable?.();
    if (!w) {
      await dir.removeEntry(key).catch(() => {});
      return false; // e.g. Safari without createWritable on the main thread
    }
    await w.write(blob);
    await w.close();
    return true;
  } catch {
    return false;
  }
}

/** Stash the open PDF of this tab so the reloaded page can reopen it. */
export async function stashPdf(info: Omit<StashInfo, "where" | "at">, blob: Blob): Promise<StashInfo> {
  const key = fileKey(info.sessionId);
  let where: StashInfo["where"] = "opfs";
  if (!(await writeOpfs(key, blob))) {
    where = "idb";
    await inTx("stash", "readwrite", (tx) => {
      tx.objectStore("stash").put({ blob, at: Date.now() }, key);
    });
  }
  const full: StashInfo = { ...info, where, at: Date.now() };
  sessionStorage.setItem(MARK, JSON.stringify(full));
  return full;
}

/** The stash marker of this tab, if any (does not load the PDF). */
export function pendingStash(): StashInfo | null {
  try {
    const raw = sessionStorage.getItem(MARK);
    return raw ? (JSON.parse(raw) as StashInfo) : null;
  } catch {
    return null;
  }
}

export async function loadStash(info: StashInfo): Promise<Blob | null> {
  const key = fileKey(info.sessionId);
  try {
    if (info.where === "opfs") {
      const dir = await opfsDir(false);
      const file = await (await dir?.getFileHandle(key))?.getFile();
      // Copy into memory: the OPFS file is deleted right after the restore.
      return file ? new Blob([await file.arrayBuffer()], { type: "application/pdf" }) : null;
    }
    const v = await inTx("stash", "readonly", (tx) => req(tx.objectStore("stash").get(key) as IDBRequest<{ blob: Blob } | undefined>));
    return v?.blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteStash(info: StashInfo): Promise<void> {
  try {
    sessionStorage.removeItem(MARK);
  } catch {
    /* ignore */
  }
  const key = fileKey(info.sessionId);
  if (info.where === "opfs") await (await opfsDir(false))?.removeEntry(key).catch(() => {});
  else await inTx("stash", "readwrite", (tx) => void tx.objectStore("stash").delete(key)).catch(() => {});
}

/** Delete stashes nobody restored (older than a day). Best effort. */
export async function purgeStaleStashes(now = Date.now()): Promise<void> {
  try {
    const dir = await opfsDir(false);
    if (dir) {
      const it = (dir as FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
      for await (const [name, h] of it) {
        if (h.kind !== "file") continue;
        const f = await (h as FileSystemFileHandle).getFile();
        if (now - f.lastModified > MAX_AGE_MS) await dir.removeEntry(name).catch(() => {});
      }
    }
  } catch {
    /* OPFS unavailable */
  }
  try {
    await inTx("stash", "readwrite", async (tx) => {
      const store = tx.objectStore("stash");
      const keys = (await req(store.getAllKeys())) as IDBValidKey[];
      for (const k of keys) {
        const v = (await req(store.get(k))) as { at?: number } | undefined;
        if (!v?.at || now - v.at > MAX_AGE_MS) store.delete(k);
      }
    });
  } catch {
    /* ignore */
  }
}
