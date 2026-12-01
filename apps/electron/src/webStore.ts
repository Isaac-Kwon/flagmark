// Web layer storage and selection (spec §12.4 "웹 층 저장과 선택").
//
// userData/web/
//   blobs/<sha256>            content-addressed file bodies (shared by every downloaded release)
//   versions/<id>.json        one record per downloaded release, id = `${version}+${build}`
//   active.json               active pointer {id, previous} (the release the user applied last)
//
// The shell also carries an EMBEDDED web layer (resources/web: files by path + release-manifest.json). The layer
// served to newly loaded windows is the newer of "embedded" and the active pointer's release, provided that
// release is complete, never failed to boot and fits this shell's API (minShell <= SHELL_API).
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { compareVersions } from "../../web/src/pwa/manifest";
import { parseReleaseManifest, type FileEntry, type ParsedManifest } from "./manifestCheck";

export interface VersionRecord {
  id: string;
  version: string;
  build: string;
  released: string;
  minShell: number;
  notes: ParsedManifest["notes"];
  files: Record<string, FileEntry>;
  createdAt: number;
  /** Every blob is stored and verified. */
  complete: boolean;
  /** Reported "booted" at least once. */
  booted?: boolean;
  /** Did not boot (or a blob was corrupt): never selected again. */
  failed?: boolean;
}

export interface Layer {
  id: string;
  version: string;
  build: string;
  released: string;
  minShell: number;
  embedded: boolean;
  files: Map<string, FileEntry>;
}

export interface ResolvedFile {
  layer: Layer;
  path: string;
  entry: FileEntry;
}

interface ActivePointer {
  id: string;
  previous?: string;
}

const ID_RE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

export const sha256Hex = (buf: Uint8Array): string => createHash("sha256").update(buf).digest("hex");

/** Atomic-enough JSON write (temp file + rename). */
async function writeJson(file: string, value: unknown): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 1));
  await rename(tmp, file);
}

function layerFromRecord(r: VersionRecord): Layer {
  return {
    id: r.id,
    version: r.version,
    build: r.build,
    released: r.released,
    minShell: r.minShell,
    embedded: false,
    files: new Map(Object.entries(r.files)),
  };
}

/** True when `a` is a newer release than `b` (version first; a same-version redeploy by release date). */
export function isNewer(a: { version: string; build: string; released: string }, b: { version: string; build: string; released: string }): boolean {
  const c = compareVersions(a.version, b.version);
  if (c !== 0) return c > 0;
  return a.build !== b.build && a.released > b.released;
}

export class WebStore {
  readonly root: string;
  readonly blobsDir: string;
  readonly versionsDir: string;
  /** Partial downloads (never inside blobs/, so garbage collection cannot race a download). */
  readonly tmpDir: string;
  private readonly activeFile: string;
  embedded!: Layer;
  /** Layer served to windows that load now. */
  current!: Layer;
  readonly records = new Map<string, VersionRecord>();
  /** Blobs whose SHA-256 was checked in this process (each blob is verified once before it is served). */
  private readonly verified = new Set<string>();

  constructor(
    userData: string,
    readonly embeddedDir: string,
    readonly shellApi: number,
  ) {
    this.root = join(userData, "web");
    this.blobsDir = join(this.root, "blobs");
    this.versionsDir = join(this.root, "versions");
    this.tmpDir = join(this.root, "tmp");
    this.activeFile = join(this.root, "active.json");
  }

  async init(): Promise<void> {
    await mkdir(this.blobsDir, { recursive: true });
    await mkdir(this.versionsDir, { recursive: true });
    await rm(this.tmpDir, { recursive: true, force: true }).catch(() => {});
    await mkdir(this.tmpDir, { recursive: true });
    const raw = await readFile(join(this.embeddedDir, "release-manifest.json"));
    const m = parseReleaseManifest(raw);
    if (!m.ok) throw new Error(`embedded web layer: ${m.detail}`);
    this.embedded = {
      id: `${m.manifest.version}+${m.manifest.build}`,
      version: m.manifest.version,
      build: m.manifest.build,
      released: m.manifest.released,
      minShell: m.manifest.minShell,
      embedded: true,
      files: new Map(m.manifest.files.map((f) => [f.path, { sha256: f.sha256, size: f.size, gz: f.gz }])),
    };
    for (const name of await readdir(this.versionsDir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const r = JSON.parse(await readFile(join(this.versionsDir, name), "utf8")) as VersionRecord;
        if (r && ID_RE.test(r.id) && `${r.id}.json` === name && r.files) this.records.set(r.id, r);
      } catch {
        /* unreadable record: ignored (and garbage-collected later) */
      }
    }
    await this.select();
  }

  private async readPointer(): Promise<ActivePointer | null> {
    try {
      const p = JSON.parse(await readFile(this.activeFile, "utf8")) as ActivePointer;
      return p && typeof p.id === "string" ? p : null;
    } catch {
      return null;
    }
  }

  /** A downloaded release may be served: complete, not failed, compatible, every blob present with its size. */
  private async usable(r: VersionRecord | undefined): Promise<boolean> {
    if (!r || !r.complete || r.failed || r.minShell > this.shellApi) return false;
    const seen = new Set<string>();
    for (const f of Object.values(r.files)) {
      if (seen.has(f.sha256)) continue;
      seen.add(f.sha256);
      try {
        if ((await stat(this.blobPath(f.sha256))).size !== f.size) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  /** Recompute the served layer: newer of embedded and the active pointer's release. */
  async select(): Promise<Layer> {
    const ptr = await this.readPointer();
    const rec = ptr ? this.records.get(ptr.id) : undefined;
    this.current = rec && (await this.usable(rec)) && isNewer(rec, this.embedded) ? layerFromRecord(rec) : this.embedded;
    return this.current;
  }

  blobPath(sha256: string): string {
    if (!SHA_RE.test(sha256)) throw new Error("bad blob hash");
    return join(this.blobsDir, sha256);
  }

  async hasBlob(sha256: string, size: number): Promise<boolean> {
    try {
      return (await stat(this.blobPath(sha256))).size === size;
    } catch {
      return false;
    }
  }

  /** File of the embedded layer by manifest path, confined to the embedded directory. */
  embeddedPath(path: string): string {
    const base = resolve(this.embeddedDir);
    const p = resolve(base, ...path.split("/"));
    if (!p.startsWith(base + sep)) throw new Error("path escapes the web layer");
    return p;
  }

  /** Path lookup in the served layer. */
  lookup(path: string): ResolvedFile | null {
    const entry = this.current.files.get(path);
    return entry ? { layer: this.current, path, entry } : null;
  }

  /**
   * Lookup in any known layer (used for lazily loaded, content-hashed chunks requested by a window that still
   * runs an older release, like the PWA's per-version records, §12.3 step 5).
   */
  lookupAny(path: string): ResolvedFile | null {
    const own = this.lookup(path);
    if (own) return own;
    const e = this.embedded.files.get(path);
    if (e) return { layer: this.embedded, path, entry: e };
    for (const r of this.records.values()) {
      if (!r.complete || r.failed) continue;
      const f = r.files[path];
      if (f) return { layer: layerFromRecord(r), path, entry: f };
    }
    return null;
  }

  /** Reads a resolved file. Downloaded blobs are SHA-256 verified on first use; a mismatch throws CorruptBlob. */
  async read(r: ResolvedFile): Promise<Buffer> {
    if (r.layer.embedded) return readFile(this.embeddedPath(r.path));
    const buf = await readFile(this.blobPath(r.entry.sha256));
    if (!this.verified.has(r.entry.sha256)) {
      if (sha256Hex(buf) !== r.entry.sha256) throw new CorruptBlob(r.layer.id, r.path);
      this.verified.add(r.entry.sha256);
    }
    return buf;
  }

  async putRecord(r: VersionRecord): Promise<void> {
    if (!ID_RE.test(r.id)) throw new Error(`bad release id ${r.id}`);
    this.records.set(r.id, r);
    await writeJson(join(this.versionsDir, `${r.id}.json`), r);
  }

  /** Switch the active pointer to a complete downloaded release (§12.3 step 5). */
  async activate(id: string): Promise<Layer> {
    const ptr = await this.readPointer();
    await writeJson(this.activeFile, { id, previous: ptr && ptr.id !== id ? ptr.id : ptr?.previous } satisfies ActivePointer);
    return this.select();
  }

  /** Mark a downloaded release bad and fall back (to the embedded layer, §12.4). */
  async markFailed(id: string): Promise<void> {
    const r = this.records.get(id);
    if (r && !r.failed) {
      r.failed = true;
      await this.putRecord(r).catch(() => {});
    }
    const ptr = await this.readPointer();
    if (ptr?.id === id) await writeJson(this.activeFile, { id: this.embedded.id, previous: id } satisfies ActivePointer).catch(() => {});
    await this.select();
  }

  async markBooted(id: string): Promise<boolean> {
    const r = this.records.get(id);
    if (!r || r.booted) return false;
    r.booted = true;
    await this.putRecord(r);
    return true;
  }

  /**
   * Delete releases other than the active one, its predecessor (kept for rollback) and those still running in
   * a window, then every blob no remaining record references (§12.3 step 6).
   */
  async collectGarbage(inUse: Iterable<string>): Promise<void> {
    const ptr = await this.readPointer();
    const keep = new Set<string>([...inUse, this.current.id]);
    if (ptr) {
      keep.add(ptr.id);
      if (ptr.previous) keep.add(ptr.previous);
    }
    for (const [id, r] of [...this.records]) {
      // Incomplete records belong to an interrupted download: keep them (resume) unless they are failed.
      if (keep.has(id) || (!r.complete && !r.failed)) continue;
      this.records.delete(id);
      await rm(join(this.versionsDir, `${id}.json`), { force: true }).catch(() => {});
    }
    const referenced = new Set<string>();
    for (const r of this.records.values()) for (const f of Object.values(r.files)) referenced.add(f.sha256);
    for (const name of await readdir(this.blobsDir).catch(() => [] as string[])) {
      if (SHA_RE.test(name) && referenced.has(name)) continue;
      await rm(join(this.blobsDir, name), { force: true }).catch(() => {});
    }
  }

  /** Hashes available locally without a network download: stored blobs plus the embedded layer's files. */
  async localHashes(files: Iterable<{ sha256: string; size: number }>): Promise<{ blobs: Set<string>; embedded: Map<string, string> }> {
    const blobs = new Set<string>();
    const embedded = new Map<string, string>(); // sha256 -> embedded path
    for (const [path, e] of this.embedded.files) if (!embedded.has(e.sha256)) embedded.set(e.sha256, path);
    for (const f of files) if (!blobs.has(f.sha256) && (await this.hasBlob(f.sha256, f.size))) blobs.add(f.sha256);
    return { blobs, embedded };
  }
}

export class CorruptBlob extends Error {
  constructor(
    readonly layerId: string,
    readonly path: string,
  ) {
    super(`web layer ${layerId}: ${path} does not match its SHA-256`);
  }
}
