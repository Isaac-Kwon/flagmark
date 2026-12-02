// Validation and signature verification of release-manifest.json (spec §12.3, §12.4). Pure Node code (no
// Electron imports) so it is unit-tested directly (apps/electron/test).
import { createPublicKey, verify } from "node:crypto";
import { parsePackageList } from "../../web/src/pwa/packages";

export interface FileEntry {
  sha256: string;
  size: number;
  gz: number;
}

export interface ManifestFile extends FileEntry {
  path: string;
}

export interface ParsedManifest {
  app: "pdf-reviewer";
  channel: "web";
  version: string;
  build: string;
  released: string;
  minShell: number;
  notes: { version: string; date?: string; en: string; ko: string }[];
  /** npm packages the release ships ("name@version"); absent in older or malformed manifests (display only). */
  packages?: string[];
  files: ManifestFile[];
}

export type ParseResult = { ok: true; manifest: ParsedManifest } | { ok: false; detail: string };

const SHA_RE = /^[0-9a-f]{64}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BUILD_RE = /^[0-9A-Za-z_-]{1,64}$/;

/**
 * A manifest path must stay inside the web layer: relative, forward slashes, no empty / "." / ".." segments,
 * no backslashes, drive letters, control characters or percent signs (paths are matched after URL decoding).
 */
export function isSafeRelPath(p: string): boolean {
  if (typeof p !== "string" || p.length === 0 || p.length > 512) return false;
  if (p.startsWith("/") || p.includes("\\") || p.includes("%") || p.includes(":")) return false;
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== ".." && !/^\s|\s$/.test(s));
}

export function parseReleaseManifest(bytes: Uint8Array): ParseResult {
  let m: ParsedManifest;
  try {
    m = JSON.parse(Buffer.from(bytes).toString("utf8")) as ParsedManifest;
  } catch {
    return { ok: false, detail: "not JSON" };
  }
  if (!m || typeof m !== "object") return { ok: false, detail: "not an object" };
  if (m.app !== "pdf-reviewer" || m.channel !== "web") return { ok: false, detail: "not a pdf-reviewer web manifest" };
  if (typeof m.version !== "string" || !VERSION_RE.test(m.version)) return { ok: false, detail: "bad version" };
  if (typeof m.build !== "string" || !BUILD_RE.test(m.build)) return { ok: false, detail: "bad build id" };
  if (typeof m.released !== "string") return { ok: false, detail: "bad release date" };
  if (!Number.isInteger(m.minShell) || m.minShell < 0) return { ok: false, detail: "bad minShell" };
  if (!Array.isArray(m.files) || m.files.length === 0) return { ok: false, detail: "no files" };
  const seen = new Set<string>();
  for (const f of m.files) {
    if (!f || !isSafeRelPath(f.path)) return { ok: false, detail: `unsafe path ${JSON.stringify(f?.path)}` };
    if (seen.has(f.path)) return { ok: false, detail: `duplicate path ${f.path}` };
    seen.add(f.path);
    if (typeof f.sha256 !== "string" || !SHA_RE.test(f.sha256)) return { ok: false, detail: `bad sha256 for ${f.path}` };
    if (!Number.isSafeInteger(f.size) || f.size < 0) return { ok: false, detail: `bad size for ${f.path}` };
    if (!Number.isSafeInteger(f.gz) || f.gz < 0) f.gz = f.size;
  }
  if (!seen.has("index.html")) return { ok: false, detail: "index.html missing" };
  const packages = parsePackageList(m.packages);
  const notes = Array.isArray(m.notes)
    ? m.notes.filter((n) => n && typeof n.version === "string" && typeof n.en === "string" && typeof n.ko === "string")
    : [];
  return {
    ok: true,
    manifest: {
      app: m.app,
      channel: m.channel,
      version: m.version,
      build: m.build,
      released: m.released,
      minShell: m.minShell,
      notes: notes.map((n) => ({ version: n.version, ...(typeof n.date === "string" ? { date: n.date } : {}), en: n.en, ko: n.ko })),
      ...(packages ? { packages } : {}),
      files: m.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, gz: f.gz })),
    },
  };
}

/**
 * Verifies the ed25519 signature (`release-manifest.json.sig`: base64 of the signature over the exact manifest
 * bytes, written by apps/web/build/release-plugin.ts) with ANY of the given SPKI public keys (key rotation).
 * Returns the id of the key that verified, or null.
 */
export function verifyManifestSignature(bytes: Uint8Array, sigText: string, keys: readonly { id: string; spki: string }[]): string | null {
  const sig = Buffer.from(sigText.trim(), "base64");
  if (sig.length !== 64) return null;
  for (const k of keys) {
    try {
      const key = createPublicKey({ key: Buffer.from(k.spki, "base64"), format: "der", type: "spki" });
      if (key.asymmetricKeyType !== "ed25519") continue;
      if (verify(null, bytes, key, sig)) return k.id;
    } catch {
      /* malformed key entry: try the next one */
    }
  }
  return null;
}
