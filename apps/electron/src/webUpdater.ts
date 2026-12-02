// E2: web layer update in the main process (spec §12.4 "웹 층 업데이트").
// Fetches release-manifest.json + .sig from WEB_UPDATE_URL, verifies the ed25519 signature with the embedded
// public keys (fail closed when there are none), rejects downgrades and releases needing a newer shell, then
// downloads only the missing hashes (no CORS in main), verifies each SHA-256 and reports progress over IPC.
import { net } from "electron";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compareVersions } from "../../web/src/pwa/manifest";
import { parseReleaseManifest, verifyManifestSignature, type ManifestFile, type ParsedManifest } from "./manifestCheck";
import type { ActionResult, ShellProgress, ShellSizes, WebCheckResult, WebErrorCode, WebReleaseInfo } from "./shellApi";
import { isNewer, sha256Hex, type WebStore, type VersionRecord } from "./webStore";

export interface WebUpdaterOptions {
  store: WebStore;
  shellApi: number;
  updateUrl: () => string;
  keys: () => readonly { id: string; spki: string }[];
  onProgress: (p: ShellProgress) => void;
  /** Retries per file after the first attempt (§12.3 step 4: retry once, then stop). */
  retries?: number;
  concurrency?: number;
}

class UpdateError extends Error {
  constructor(
    readonly code: WebErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const idOf = (m: { version: string; build: string }) => `${m.version}+${m.build}`;

function info(m: ParsedManifest): WebReleaseInfo {
  return {
    id: idOf(m),
    version: m.version,
    build: m.build,
    released: m.released,
    minShell: m.minShell,
    notes: m.notes,
    ...(m.packages ? { packages: m.packages } : {}),
  };
}

/** Unique-by-hash files of `m`. */
function uniqueFiles(m: ParsedManifest): ManifestFile[] {
  const seen = new Set<string>();
  return m.files.filter((f) => (seen.has(f.sha256) ? false : (seen.add(f.sha256), true)));
}

export class WebUpdater {
  private latest: ParsedManifest | null = null;
  private abort: AbortController | null = null;
  private busy = false;

  constructor(private readonly o: WebUpdaterOptions) {}

  private async fetchBytes(url: string, signal?: AbortSignal): Promise<{ status: number; bytes: Buffer }> {
    let res: Response;
    try {
      res = await net.fetch(url, { cache: "no-store", signal, redirect: "follow" });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw err;
      throw new UpdateError("network", String((err as Error)?.message ?? err));
    }
    return { status: res.status, bytes: res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0) };
  }

  /** Fetch + verify the published manifest. Never throws: errors become {ok:false}. */
  async check(): Promise<WebCheckResult> {
    const store = this.o.store;
    const keys = this.o.keys();
    if (keys.length === 0) {
      // Fail closed: without a public key nothing downloaded can be trusted (§12.4).
      return { ok: false, code: "no-keys", detail: "this build has no web-signing public key" };
    }
    try {
      const base = this.o.updateUrl();
      const t = Date.now();
      const man = await this.fetchBytes(`${base}release-manifest.json?t=${t}`);
      if (man.status !== 200) throw new UpdateError("network", `release-manifest.json: HTTP ${man.status}`);
      const sig = await this.fetchBytes(`${base}release-manifest.json.sig?t=${t}`);
      if (sig.status === 404) throw new UpdateError("unsigned", "release-manifest.json.sig not published");
      if (sig.status !== 200) throw new UpdateError("network", `release-manifest.json.sig: HTTP ${sig.status}`);
      if (!verifyManifestSignature(man.bytes, sig.bytes.toString("utf8"), keys))
        throw new UpdateError("bad-signature", "signature does not match any trusted key");
      const parsed = parseReleaseManifest(man.bytes);
      if (!parsed.ok) throw new UpdateError("invalid", parsed.detail);
      const m = parsed.manifest;
      const active = store.current;
      const rec = store.records.get(idOf(m));
      const activeInfo = { id: active.id, version: active.version, embedded: active.embedded };
      // Downgrade protection: a release that is not newer than the served layer is never offered or applied.
      // A release that already failed to boot is not offered again.
      if (idOf(m) === active.id || !isNewer(m, active) || rec?.failed) {
        this.latest = null;
        return { ok: true, latest: null, active: activeInfo, complete: true, needsShell: false };
      }
      this.latest = m;
      const { blobs } = await store.localHashes(m.files);
      const complete = uniqueFiles(m).every((f) => blobs.has(f.sha256));
      return { ok: true, latest: info(m), active: activeInfo, complete, needsShell: m.minShell > this.o.shellApi };
    } catch (err) {
      const code = err instanceof UpdateError ? err.code : "network";
      return { ok: false, code, detail: String((err as Error)?.message ?? err) };
    }
  }

  async sizes(): Promise<ShellSizes | null> {
    const m = this.latest;
    if (!m) return null;
    const { blobs, embedded } = await this.o.store.localHashes(m.files);
    const missing = uniqueFiles(m).filter((f) => !blobs.has(f.sha256) && !embedded.has(f.sha256));
    const sum = (list: { size: number }[]) => list.reduce((n, f) => n + f.size, 0);
    return {
      current: sum([...this.o.store.current.files.values()]),
      after: sum(m.files),
      download: sum(missing),
      downloadGz: missing.reduce((n, f) => n + (f.gz || f.size), 0),
      downloadFiles: missing.length,
    };
  }

  cancel(): void {
    this.abort?.abort();
  }

  /** Download one file into blobs/ through tmp/, verifying its SHA-256. */
  private async fetchBlob(f: ManifestFile, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
    const store = this.o.store;
    const url = `${this.o.updateUrl()}${f.path.split("/").map(encodeURIComponent).join("/")}?pr-dl=${f.sha256}`;
    let res: Response;
    try {
      res = await net.fetch(url, { cache: "no-store", signal, redirect: "follow" });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw err;
      throw new UpdateError("download", `${f.path}: ${String((err as Error)?.message ?? err)}`);
    }
    if (!res.ok) throw new UpdateError("download", `${f.path}: HTTP ${res.status}`);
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
        if (got > f.size) throw new UpdateError("download", `${f.path}: larger than announced`);
      }
    }
    const buf = Buffer.concat(parts, got);
    if (sha256Hex(buf) !== f.sha256) throw new UpdateError("download", `${f.path}: SHA-256 mismatch`);
    const tmp = join(store.tmpDir, `${f.sha256}.${randomUUID()}`);
    await writeFile(tmp, buf);
    await rename(tmp, store.blobPath(f.sha256));
  }

  /** Copy a file that the embedded layer already has (same hash) instead of downloading it. */
  private async copyEmbedded(f: ManifestFile, embeddedPath: string): Promise<boolean> {
    const store = this.o.store;
    try {
      const src = store.embeddedPath(embeddedPath);
      if (sha256Hex(await readFile(src)) !== f.sha256) return false;
      const tmp = join(store.tmpDir, `${f.sha256}.${randomUUID()}`);
      await copyFile(src, tmp);
      await rename(tmp, store.blobPath(f.sha256));
      return true;
    } catch {
      return false;
    }
  }

  async download(): Promise<ActionResult> {
    const m = this.latest;
    if (!m) return { ok: false, code: "no-update" };
    if (m.minShell > this.o.shellApi) return { ok: false, code: "needs-shell" };
    if (this.busy) return { ok: false, code: "busy" };
    this.busy = true;
    const abort = new AbortController();
    this.abort = abort;
    const store = this.o.store;
    try {
      const id = idOf(m);
      const files: VersionRecord["files"] = {};
      for (const f of m.files) files[f.path] = { sha256: f.sha256, size: f.size, gz: f.gz };
      const existing = store.records.get(id);
      // Record first (incomplete): garbage collection keeps every blob a record references.
      const rec: VersionRecord = existing ?? {
        id,
        version: m.version,
        build: m.build,
        released: m.released,
        minShell: m.minShell,
        notes: m.notes,
        files,
        createdAt: Date.now(),
        complete: false,
      };
      if (!existing) await store.putRecord(rec);

      const { blobs, embedded } = await store.localHashes(m.files);
      const todo: ManifestFile[] = [];
      for (const f of uniqueFiles(m)) {
        if (blobs.has(f.sha256)) continue;
        const local = embedded.get(f.sha256);
        if (local && (await this.copyEmbedded(f, local))) continue;
        todo.push(f);
      }
      const p: ShellProgress = { bytes: 0, total: todo.reduce((n, f) => n + f.size, 0), files: 0, filesTotal: todo.length };
      this.o.onProgress({ ...p });
      const queue = todo.slice();
      let failed: unknown = null;
      const worker = async () => {
        for (let f = queue.shift(); f && !failed; f = queue.shift()) {
          for (let attempt = 0; ; attempt++) {
            let counted = 0;
            try {
              await this.fetchBlob(f, abort.signal, (n) => {
                counted += n;
                p.bytes += n;
                this.o.onProgress({ ...p });
              });
              p.files++;
              this.o.onProgress({ ...p });
              break;
            } catch (err) {
              p.bytes -= counted;
              this.o.onProgress({ ...p });
              if (abort.signal.aborted || attempt >= (this.o.retries ?? 1)) {
                failed ??= err;
                return;
              }
            }
          }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, this.o.concurrency ?? 4) }, worker));
      if (abort.signal.aborted) return { ok: false, code: "cancelled" };
      if (failed) throw failed;
      rec.complete = true;
      await store.putRecord(rec);
      return { ok: true };
    } catch (err) {
      if (abort.signal.aborted) return { ok: false, code: "cancelled" };
      return { ok: false, code: err instanceof UpdateError ? err.code : "download", detail: String((err as Error)?.message ?? err) };
    } finally {
      this.busy = false;
      this.abort = null;
      // Drop partial files of an interrupted download (completed blobs are already in blobs/).
      await rm(store.tmpDir, { recursive: true, force: true })
        .then(() => mkdir(store.tmpDir, { recursive: true }))
        .catch(() => {});
    }
  }

  /** Switch the active pointer to the downloaded release (the renderer then reloads its session's windows). */
  async apply(): Promise<ActionResult> {
    const m = this.latest;
    const store = this.o.store;
    if (!m) return { ok: false, code: "no-update" };
    if (this.busy) return { ok: false, code: "busy" };
    if (m.minShell > this.o.shellApi) return { ok: false, code: "needs-shell" };
    const id = idOf(m);
    if (store.current.id === id) return { ok: true }; // already switched (another window applied it)
    if (compareVersions(m.version, store.current.version) < 0 || !isNewer(m, store.current))
      return { ok: false, code: "no-update", detail: "not newer than the active web layer" };
    const rec = store.records.get(id);
    if (!rec?.complete) return { ok: false, code: "no-update", detail: "not downloaded" };
    const layer = await store.activate(id);
    if (layer.id !== id) return { ok: false, code: "download", detail: "the downloaded files are incomplete" };
    return { ok: true };
  }
}
