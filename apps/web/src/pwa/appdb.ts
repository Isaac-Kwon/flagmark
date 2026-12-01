// Page-side access to IndexedDB "pdf-reviewer-app" (version records, active pointer, PDF stash).
// Mirrors the schema in public/sw.js; both sides must open the same DB_VERSION with the same upgrade code.
import type { VersionRecord } from "./manifest";

export const APP_DB = "pdf-reviewer-app";
const DB_VERSION = 1;

export interface PendingSwitch {
  /** Release id the pointer was switched to and that must report "booted". */
  id: string;
  previous: string;
  at: number;
}

export interface RolledBack {
  from: string;
  to: string;
  at: number;
}

let dbp: Promise<IDBDatabase> | null = null;

export function openAppDb(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(APP_DB, DB_VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("versions")) d.createObjectStore("versions", { keyPath: "id" });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
        if (!d.objectStoreNames.contains("stash")) d.createObjectStore("stash");
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => {
          d.close();
          dbp = null;
        };
        resolve(d);
      };
      r.onerror = () => {
        dbp = null;
        reject(r.error);
      };
    });
  }
  return dbp;
}

export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Runs fn in one transaction; resolves with its result after the transaction committed. */
export async function inTx<T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T> | T,
): Promise<T> {
  const tx = (await openAppDb()).transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
  const result = await fn(tx);
  await done;
  return result;
}

export function getMeta<T>(key: string): Promise<T | undefined> {
  return inTx("meta", "readonly", (tx) => req(tx.objectStore("meta").get(key) as IDBRequest<T | undefined>));
}

export function deleteMeta(key: string): Promise<void> {
  return inTx("meta", "readwrite", (tx) => {
    tx.objectStore("meta").delete(key);
  });
}

export function getRecord(id: string): Promise<VersionRecord | undefined> {
  return inTx("versions", "readonly", (tx) => req(tx.objectStore("versions").get(id) as IDBRequest<VersionRecord | undefined>));
}

export function putRecord(rec: VersionRecord): Promise<void> {
  return inTx("versions", "readwrite", (tx) => {
    tx.objectStore("versions").put(rec);
  });
}

/**
 * Switch the active pointer to `id` (keeps the old one as "previous" for rollback) and mark the switch
 * pending until the new release reports "booted" (§12.3 steps 5-6).
 */
export function switchPointer(id: string): Promise<string | null> {
  return inTx(["meta", "versions"], "readwrite", async (tx) => {
    const meta = tx.objectStore("meta");
    const versions = tx.objectStore("versions");
    const active = ((await req(meta.get("active"))) as string | undefined) ?? null;
    const rec = (await req(versions.get(id))) as VersionRecord | undefined;
    if (!rec || !rec.complete) throw new Error(`release ${id} is not downloaded`);
    if (active === id) return active;
    rec.activatedAt = Date.now();
    rec.failed = false;
    versions.put(rec);
    meta.put(id, "active");
    if (active) {
      meta.put(active, "previous");
      meta.put({ id, previous: active, at: Date.now() } satisfies PendingSwitch, "pending");
    }
    return active;
  });
}

/**
 * This window already runs release `id` (it was loaded from the network, e.g. with a hard reload, §12.3
 * "실행 중인 최신 버전 채택") and its files are now cached: make it the active release. No pending switch:
 * it has booted already, so there is nothing to roll back. Returns the previous active id (null if unchanged).
 */
export function adoptPointer(id: string): Promise<string | null> {
  return inTx(["meta", "versions"], "readwrite", async (tx) => {
    const meta = tx.objectStore("meta");
    const versions = tx.objectStore("versions");
    const active = ((await req(meta.get("active"))) as string | undefined) ?? null;
    const rec = (await req(versions.get(id))) as VersionRecord | undefined;
    if (!rec || !rec.complete) throw new Error(`release ${id} is not downloaded`);
    if (active === id) return null;
    rec.activatedAt = Date.now();
    rec.booted = true;
    rec.failed = false;
    versions.put(rec);
    meta.put(id, "active");
    if (active) meta.put(active, "previous");
    // A switch still being verified is superseded by a release that is known to run.
    meta.delete("pending");
    return active;
  });
}

/** The running release booted: clear the pending switch if it was this one and remember the success. */
export function markBooted(id: string): Promise<boolean> {
  return inTx(["meta", "versions"], "readwrite", async (tx) => {
    const meta = tx.objectStore("meta");
    const versions = tx.objectStore("versions");
    const rec = (await req(versions.get(id))) as VersionRecord | undefined;
    if (rec && !rec.booted) {
      rec.booted = true;
      versions.put(rec);
    }
    const pending = (await req(meta.get("pending"))) as PendingSwitch | undefined;
    if (pending?.id === id) meta.delete("pending");
    return !!rec;
  });
}
