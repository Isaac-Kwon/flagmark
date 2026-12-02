import { describe, expect, it } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareVersions,
  computeSizes,
  formatBytes,
  formatReleased,
  isReleaseManifest,
  isUpdate,
  missingFiles,
  notesBetween,
  noteText,
  recordFromManifest,
  releaseDetail,
  releaseLabel,
  type ReleaseManifest,
} from "../src/pwa/manifest";
import { summarize, type UpdateLayer } from "../src/pwa/provider";
import { gitCommit, readReleaseNotes, releasedStamp, signManifest } from "../build/release-plugin";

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
    packages: null,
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
  it("flags a shell that can only open its download page", () => {
    const shell = layer({ id: "shell", phase: "ready", finalAction: "open-download-page" });
    expect(summarize([shell]).downloadPage).toBe(true);
    expect(summarize([layer({ phase: "ready" })]).downloadPage).toBe(false);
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

describe("release identity (version · build · deploy time)", () => {
  it("stamps the build time with minutes and timezone; RELEASE_DATE overrides it", () => {
    expect(releasedStamp(new Date("2026-12-01T05:03:59.123Z"), undefined)).toBe("2026-12-01T05:03Z");
    expect(releasedStamp(new Date(), "2026-11-30T23:00Z")).toBe("2026-11-30T23:00Z");
  });
  it("takes the commit from GITHUB_SHA, else from git; never a non-SHA value", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(gitCommit(sha.toUpperCase())).toBe(sha);
    // Fallback: this checkout's HEAD. Pass "" (not undefined): undefined would pick up the default
    // parameter, process.env.GITHUB_SHA, which CI always sets.
    expect(gitCommit("")).toMatch(/^[0-9a-f]{40}$/);
    expect(gitCommit("not-a-sha")).toMatch(/^[0-9a-f]{40}$/);
    // Outside any repository: unknown.
    expect(gitCommit("", mkdtempSync(join(tmpdir(), "no-git-")))).toBe("");
  });
  it("formats deploy times in local time, keeps date-only values", () => {
    const iso = "2026-12-01T05:03Z";
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, "0");
    expect(formatReleased(iso)).toBe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:03`);
    expect(formatReleased("2026-12-01")).toBe("2026-12-01");
    expect(formatReleased(undefined)).toBe("");
  });
  it("labels add build and time only when the versions are equal", () => {
    const a = { version: "0.2.0", build: "f4d4d03aaaaa", released: "2026-12-01" };
    const b = { version: "0.2.0", build: "0123456bbbbb", released: "2026-12-02" };
    expect(releaseDetail(a)).toBe("0.2.0 · f4d4d03 · 2026-12-01");
    expect(releaseDetail({ version: "0.2.0", build: "" })).toBe("0.2.0");
    expect(releaseLabel(b, a)).toBe("0.2.0 · 0123456 · 2026-12-02");
    expect(releaseLabel({ ...b, version: "0.3.0" }, a)).toBe("0.3.0");
    expect(releaseLabel(a, null)).toBe("0.2.0");
  });
});
