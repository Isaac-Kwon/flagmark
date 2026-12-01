// Page-side download of a new release: only missing hashes, streamed with byte progress, SHA-256 verified,
// one retry per file, cancellable. Downloaded blobs stay in the cache even when a later file fails (§12.3 step 4).
import { getRecord, putRecord } from "./appdb";
import { missingFiles, recordFromManifest, releaseId, type ReleaseFile, type ReleaseManifest } from "./manifest";

export const ASSETS_CACHE = "pdf-reviewer-assets";

/** Synthetic URL of a content-addressed blob (same as public/sw.js). */
export function blobUrl(sha256: string, base = import.meta.env.BASE_URL): string {
  return new URL(`${base}__blob/${sha256}`, location.origin).href;
}

/** URL used to download one release file. "pr-dl" bypasses the service worker and HTTP caches. */
export function downloadUrl(f: ReleaseFile, base = import.meta.env.BASE_URL): string {
  const path = f.path.split("/").map(encodeURIComponent).join("/");
  return new URL(`${base}${path}?pr-dl=${f.sha256}`, location.origin).href;
}

/** Hashes of `m` that are already cached. Uses only caches.open(name), never caches.match() (§12.2). */
export async function cachedHashes(m: ReleaseManifest): Promise<Set<string>> {
  const have = new Set<string>();
  if (typeof caches === "undefined") return have;
  const cache = await caches.open(ASSETS_CACHE);
  const unique = [...new Set(m.files.map((f) => f.sha256))];
  await Promise.all(
    unique.map(async (sha) => {
      if (await cache.match(blobUrl(sha))) have.add(sha);
    }),
  );
  return have;
}

export async function sha256Hex(buf: BufferSource): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

export interface DownloadProgress {
  bytes: number;
  total: number;
  files: number;
  filesTotal: number;
}

export class DownloadError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
  }
}

async function fetchOnce(f: ReleaseFile, signal: AbortSignal, onBytes: (n: number) => void): Promise<{ buf: Uint8Array<ArrayBuffer>; type: string | null }> {
  let res: Response;
  try {
    res = await fetch(downloadUrl(f), { cache: "no-store", signal });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new DownloadError(String((err as Error)?.message ?? err), f.path); // offline / connection dropped
  }
  if (!res.ok) throw new DownloadError(`HTTP ${res.status}`, f.path);
  const parts: Uint8Array[] = [];
  let got = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.byteLength;
      onBytes(value.byteLength);
    }
  } else {
    const b = new Uint8Array(await res.arrayBuffer());
    parts.push(b);
    got = b.byteLength;
    onBytes(got);
  }
  const buf = new Uint8Array(new ArrayBuffer(got));
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.byteLength;
  }
  if ((await sha256Hex(buf)) !== f.sha256) throw new DownloadError("SHA-256 mismatch", f.path);
  return { buf, type: res.headers.get("content-type") };
}

/**
 * Downloads the files of `m` that are not cached and records the release as complete.
 * Throws (AbortError on cancel, DownloadError otherwise); what was downloaded stays cached.
 */
export async function downloadRelease(
  m: ReleaseManifest,
  opts: { signal: AbortSignal; onProgress: (p: DownloadProgress) => void; concurrency?: number },
): Promise<void> {
  const id = releaseId(m);
  // Record first (incomplete): the service worker's cleanup keeps blobs referenced by any record.
  const existing = await getRecord(id);
  const rec = existing ?? recordFromManifest(m);
  if (!existing) await putRecord(rec);

  const cache = await caches.open(ASSETS_CACHE);
  const todo = missingFiles(m, await cachedHashes(m));
  const p: DownloadProgress = { bytes: 0, total: todo.reduce((n, f) => n + f.size, 0), files: 0, filesTotal: todo.length };
  opts.onProgress({ ...p });
  const queue = todo.slice();
  let failed: unknown = null;

  const worker = async () => {
    for (let f = queue.shift(); f && !failed; f = queue.shift()) {
      let attempt = 0;
      for (;;) {
        let counted = 0;
        try {
          const { buf, type } = await fetchOnce(f, opts.signal, (n) => {
            counted += n;
            p.bytes += n;
            opts.onProgress({ ...p });
          });
          await cache.put(
            blobUrl(f.sha256),
            new Response(buf, { headers: { "content-type": type ?? "application/octet-stream", "content-length": String(buf.byteLength) } }),
          );
          p.files++;
          opts.onProgress({ ...p });
          break;
        } catch (err) {
          p.bytes -= counted; // the failed attempt's bytes do not count
          opts.onProgress({ ...p });
          if (opts.signal.aborted || (err as Error)?.name === "AbortError" || attempt++ >= 1) {
            failed ??= err;
            return;
          }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  if (failed) throw failed;
  opts.signal.throwIfAborted();
  rec.complete = true;
  await putRecord(rec);
}
