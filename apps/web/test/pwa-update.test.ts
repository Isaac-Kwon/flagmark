import { describe, expect, it } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareVersions,
  computeSizes,
  formatBytes,
  isReleaseManifest,
  isUpdate,
  missingFiles,
  notesBetween,
  noteText,
  recordFromManifest,
  type ReleaseManifest,
} from "../src/pwa/manifest";
import { summarize, type UpdateLayer } from "../src/pwa/provider";
import { readReleaseNotes, signManifest } from "../build/release-plugin";

const h = (c: string) => c.repeat(64);

function manifest(over: Partial<ReleaseManifest> = {}): ReleaseManifest {
  return {
    app: "pdf-reviewer",
    channel: "web",
    version: "1.1.0",
    build: "bbbbbbbbbbbb",
    released: "2026-12-01",
    minShell: 1,
    notes: [
      { version: "1.1.0", en: "new", ko: "새" },
      { version: "1.0.1", en: "fix", ko: "수정" },
      { version: "1.0.0", en: "first", ko: "처음" },
    ],
    files: [
      { path: "index.html", sha256: h("1"), size: 100, gz: 50 },
      { path: "assets/app-core.x.js", sha256: h("2"), size: 1000, gz: 300 },
      { path: "assets/vendor-preact.y.js", sha256: h("3"), size: 500, gz: 200 },
      { path: "icons/a.png", sha256: h("4"), size: 40, gz: 40 },
      { path: "icons/b.png", sha256: h("4"), size: 40, gz: 40 },
    ],
    ...over,
  };
}

describe("versions", () => {
  it("compares numerically with pre-releases first", () => {
    expect(compareVersions("1.10.0", "1.9.3")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-beta", "1.0.0")).toBe(-1);
    expect(compareVersions("v2.0.0", "1.99.99")).toBe(1);
  });

  it("offers higher versions and redeploys, never downgrades", () => {
    expect(isUpdate({ version: "1.1.0", build: "a" }, { version: "1.0.0", build: "b" })).toBe(true);
    expect(isUpdate({ version: "1.0.0", build: "a" }, { version: "1.0.0", build: "b" })).toBe(true);
    expect(isUpdate({ version: "1.0.0", build: "a" }, { version: "1.0.0", build: "a" })).toBe(false);
    expect(isUpdate({ version: "0.9.0", build: "a" }, { version: "1.0.0", build: "b" })).toBe(false);
  });

  it("collects the notes of all skipped versions", () => {
    const n = notesBetween(manifest().notes, "1.0.0", "1.1.0");
    expect(n.map((x) => x.version)).toEqual(["1.1.0", "1.0.1"]);
    expect(noteText(n[0], "ko")).toBe("새");
    expect(noteText(n[0], "de")).toBe("new");
  });
});

describe("sizes", () => {
  it("counts every file for totals and unique missing hashes for the download", () => {
    const m = manifest();
    const cur = recordFromManifest(manifest({ files: m.files.slice(0, 3) }));
    const s = computeSizes(m, cur, new Set([h("1"), h("3")]));
    expect(s.current).toBe(1600);
    expect(s.after).toBe(1680);
    // app-core + one copy of the shared icon hash
    expect(s.download).toBe(1040);
    expect(s.downloadGz).toBe(340);
    expect(s.downloadFiles).toBe(2);
    expect(missingFiles(m, new Set()).length).toBe(4);
    expect(computeSizes(m, null, new Set()).current).toBeNull();
  });

  it("formats bytes", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(340 * 1024)).toBe("340 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });

  it("validates manifests", () => {
    expect(isReleaseManifest(manifest())).toBe(true);
    expect(isReleaseManifest({ ...manifest(), app: "other" })).toBe(false);
    expect(isReleaseManifest({ ...manifest(), files: [{ path: "x", sha256: "nothex", size: 1, gz: 1 }] })).toBe(false);
  });

  it("builds records keyed by version+build", () => {
    const r = recordFromManifest(manifest(), 5);
    expect(r.id).toBe("1.1.0+bbbbbbbbbbbb");
    expect(r.files["icons/b.png"]).toEqual({ sha256: h("4"), size: 40, gz: 40 });
    expect(r.complete).toBe(false);
    expect(r.createdAt).toBe(5);
  });
});

describe("provider summary", () => {
  const layer = (p: Partial<UpdateLayer>): UpdateLayer => ({
    id: "web",
    current: "1.0.0",
    next: "1.1.0",
    phase: "available",
    notes: [],
    sizes: null,
    progress: null,
    error: null,
    readyElsewhere: false,
    finalAction: "reload",
    ...p,
  });
  it("picks the most advanced layer", () => {
    expect(summarize([layer({ phase: "available" }), layer({ id: "shell", phase: "ready" })]).phase).toBe("ready");
    expect(summarize([layer({ phase: "downloading", progress: { bytes: 50, total: 200, files: 0, filesTotal: 2 } })]).percent).toBe(25);
    expect(summarize([layer({ next: null, phase: "uptodate" })]).phase).toBe("idle");
  });
});

describe("release build helpers", () => {
  it("reads at most 10 bilingual notes", () => {
    const dir = mkdtempSync(join(tmpdir(), "notes-"));
    const file = join(dir, "notes.json");
    writeFileSync(file, JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ version: `1.${12 - i}.0`, en: "e", ko: "k" }))));
    const n = readReleaseNotes(file);
    expect(n.length).toBe(10);
    expect(n[0].version).toBe("1.12.0");
    writeFileSync(file, JSON.stringify([{ version: "1.0.0", en: "e" }]));
    expect(() => readReleaseNotes(file)).toThrow(/ko/);
    expect(readReleaseNotes(join(dir, "missing.json"))).toEqual([]);
  });

  it("signs the manifest with ed25519 (PEM or base64 DER)", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const bytes = Buffer.from('{"app":"pdf-reviewer"}\n');
    const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const der = (privateKey.export({ format: "der", type: "pkcs8" }) as Buffer).toString("base64");
    for (const key of [pem, der]) {
      const sig = Buffer.from(signManifest(bytes, key), "base64");
      expect(verify(null, bytes, publicKey, sig)).toBe(true);
    }
  });
});
