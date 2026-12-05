// Unit tests of the Electron shell's pure parts: manifest validation + signature check (key rotation),
// app:// routing / path normalization, and web layer selection / fallback / garbage collection.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSafeRelPath, parseReleaseManifest, verifyManifestSignature } from "../src/manifestCheck";
import { appPath, normalizeRelPath, resolveRequest } from "../src/routing";
import { WebStore, isNewer, type VersionRecord } from "../src/webStore";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

function manifest(version: string, files: Record<string, string>, extra: Record<string, unknown> = {}) {
  return {
    app: "pdf-reviewer",
    channel: "web",
    version,
    build: sha(version).slice(0, 12),
    released: "2026-12-01",
    minShell: 1,
    notes: [],
    files: Object.entries(files).map(([path, body]) => ({ path, sha256: sha(body), size: Buffer.byteLength(body), gz: 1 })),
    ...extra,
  };
}

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { spki: publicKey.export({ format: "der", type: "spki" }).toString("base64"), privateKey };
}

describe("release manifest", () => {
  it("accepts a well-formed manifest and rejects unsafe paths", () => {
    const ok = parseReleaseManifest(Buffer.from(JSON.stringify(manifest("1.2.3", { "index.html": "x", "assets/a.js": "y" }))));
    expect(ok.ok).toBe(true);
    for (const bad of ["../x", "a/../b", "/abs", "a\\b", "C:/x", "a//b", "./a", "a/%2e%2e/b", "a\u0000b", ""]) {
      expect(isSafeRelPath(bad), bad).toBe(false);
      const m = manifest("1.0.0", { "index.html": "x" });
      m.files.push({ path: bad, sha256: sha("z"), size: 1, gz: 1 });
      expect(parseReleaseManifest(Buffer.from(JSON.stringify(m))).ok, bad).toBe(false);
    }
    expect(isSafeRelPath("pdfjs/6.5.438/cmaps/UniKS-UTF16-H.bcmap")).toBe(true);
  });

  it("rejects other apps, bad versions, missing index.html and bad hashes", () => {
    const parse = (m: unknown) => parseReleaseManifest(Buffer.from(JSON.stringify(m))).ok;
    expect(parse({ ...manifest("1.0.0", { "index.html": "x" }), app: "other" })).toBe(false);
    expect(parse(manifest("1.0", { "index.html": "x" }))).toBe(false);
    expect(parse(manifest("1.0.0", { "a.js": "x" }))).toBe(false);
    const m = manifest("1.0.0", { "index.html": "x" });
    m.files[0].sha256 = "nothex";
    expect(parse(m)).toBe(false);
    expect(parseReleaseManifest(Buffer.from("{not json")).ok).toBe(false);
  });

  it("verifies ed25519 signatures with any trusted key (rotation) and rejects others", () => {
    const bytes = Buffer.from(JSON.stringify(manifest("1.0.0", { "index.html": "x" })));
    const oldKey = keypair();
    const newKey = keypair();
    const stranger = keypair();
    const sigNew = sign(null, bytes, newKey.privateKey).toString("base64") + "\n";
    const keys = [
      { id: "broken", spki: "AAAA" },
      { id: "old", spki: oldKey.spki },
      { id: "new", spki: newKey.spki },
    ];
    expect(verifyManifestSignature(bytes, sigNew, keys)).toBe("new");
    expect(verifyManifestSignature(bytes, sigNew, [{ id: "old", spki: oldKey.spki }])).toBeNull();
    expect(verifyManifestSignature(bytes, sign(null, bytes, stranger.privateKey).toString("base64"), keys)).toBeNull();
    expect(verifyManifestSignature(Buffer.concat([bytes, Buffer.from(" ")]), sigNew, keys)).toBeNull();
    expect(verifyManifestSignature(bytes, "garbage", keys)).toBeNull();
    expect(verifyManifestSignature(bytes, sigNew, [])).toBeNull();
  });
});

describe("app:// routing", () => {
  it("normalizes paths strictly", () => {
    expect(normalizeRelPath("")).toBe("");
    expect(normalizeRelPath("assets/app.js")).toBe("assets/app.js");
    expect(normalizeRelPath("a%20b/c.txt")).toBe("a b/c.txt");
    expect(normalizeRelPath("dir/")).toBe("dir/");
    for (const bad of ["..", "a/../b", "a/%2e%2e/b", "a%2fb", "a%5cb", "a//b", "%E0%A4%A", "c:/x", "a/%00"]) expect(normalizeRelPath(bad), bad).toBeNull();
  });

  function storeWith(files: string[]): WebStore {
    const s = new WebStore(tmpdir(), tmpdir(), 1);
    const layer = {
      id: "1.0.0+abc",
      version: "1.0.0",
      build: "abc",
      released: "2026-12-01",
      minShell: 1,
      embedded: true,
      files: new Map(files.map((p) => [p, { sha256: sha(p), size: 1, gz: 1 }])),
    };
    s.embedded = layer;
    s.current = layer;
    return s;
  }

  it("serves files, index.html for navigations, and refuses everything else", () => {
    const s = storeWith(["index.html", "assets/app.js", "THIRD_PARTY_NOTICES.txt"]);
    const r = (url: string, dest: string | null = null, method = "GET") => {
      const x = resolveRequest(s, method, url, dest);
      return x.file ? `${x.status}:${x.file.path}${x.navigation ? ":nav" : ""}` : `${x.status}${x.location ? `>${x.location}` : ""}`;
    };
    expect(r("app://flagmark/")).toBe("200:index.html:nav");
    expect(r("app://flagmark")).toBe("200:index.html:nav");
    expect(r("app://flagmark/?pane=notes&session=x")).toBe("200:index.html:nav");
    expect(r("app://flagmark/some/route")).toBe("200:index.html:nav");
    expect(r("app://flagmark/assets/app.js")).toBe("200:assets/app.js");
    expect(r("app://flagmark/THIRD_PARTY_NOTICES.txt", "document")).toBe("200:THIRD_PARTY_NOTICES.txt");
    expect(r("app://flagmark/assets/missing.js")).toBe("404");
    expect(r("app://flagmark/other/index.html")).toBe("404");
    expect(r("app://evil/index.html")).toBe("404");
    // The origin before shell 0.8.0 is no longer served (its notes stay behind, by decision).
    expect(r("app://pdf-reviewer/")).toBe("404");
    expect(r("app://flagmark/a%2f..%2fb.js")).toBe("400");
    expect(r("app://flagmark/assets/app.js", null, "POST")).toBe("405");
  });

  it("serves a layer built for the legacy /pdf-reviewer/ base from the same files", () => {
    const s = storeWith(["index.html", "assets/app.js"]);
    const r = (url: string) => {
      const x = resolveRequest(s, "GET", url, null);
      return x.file ? `${x.status}:${x.file.path}${x.navigation ? ":nav" : ""}` : `${x.status}`;
    };
    expect(r("app://flagmark/pdf-reviewer/")).toBe("200:index.html:nav");
    expect(r("app://flagmark/pdf-reviewer")).toBe("200:index.html:nav");
    expect(r("app://flagmark/pdf-reviewer/?pane=notes&session=x")).toBe("200:index.html:nav");
    expect(r("app://flagmark/pdf-reviewer/assets/app.js")).toBe("200:assets/app.js");
    expect(r("app://flagmark/pdf-reviewer/a%2f..%2fb.js")).toBe("400");
    expect(appPath("/pdf-reviewer/assets/app.js")).toBe("assets/app.js");
    expect(appPath("/pdf-reviewerx/app.js")).toBe("pdf-reviewerx/app.js");
  });
});

describe("web layer store", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function setup() {
    const root = mkdtempSync(join(tmpdir(), "pr-store-"));
    dirs.push(root);
    const embeddedDir = join(root, "embedded");
    mkdirSync(join(embeddedDir, "assets"), { recursive: true });
    const files = { "index.html": "<html>1.0.0</html>", "assets/a.js": "a" };
    for (const [p, b] of Object.entries(files)) writeFileSync(join(embeddedDir, p), b);
    writeFileSync(join(embeddedDir, "release-manifest.json"), JSON.stringify(manifest("1.0.0", files)));
    return { userData: join(root, "user"), embeddedDir };
  }

  async function addRelease(s: WebStore, version: string, files: Record<string, string>, opts: { complete?: boolean; minShell?: number } = {}) {
    const m = manifest(version, files, { minShell: opts.minShell ?? 1 });
    for (const [, b] of Object.entries(files)) writeFileSync(s.blobPath(sha(b)), b);
    const rec: VersionRecord = {
      id: `${m.version}+${m.build}`,
      version: m.version,
      build: m.build,
      released: m.released,
      minShell: m.minShell,
      notes: [],
      files: Object.fromEntries(m.files.map((f) => [f.path, { sha256: f.sha256, size: f.size, gz: f.gz }])),
      createdAt: 0,
      complete: opts.complete ?? true,
    };
    await s.putRecord(rec);
    return rec;
  }

  it("serves the newer of embedded and the active downloaded release, and falls back when it fails", async () => {
    const { userData, embeddedDir } = setup();
    const s = new WebStore(userData, embeddedDir, 1);
    await s.init();
    expect(s.current.embedded).toBe(true);

    const newer = await addRelease(s, "1.1.0", { "index.html": "<html>1.1.0</html>", "assets/a.js": "a", "assets/b.js": "b" });
    expect((await s.activate(newer.id)).id).toBe(newer.id);
    expect((await s.read(s.lookup("assets/b.js")!)).toString()).toBe("b");
    // Lazy chunk of the embedded release still resolves for windows running it.
    expect(s.lookupAny("assets/a.js")).not.toBeNull();

    // Reopen: pointer persisted.
    const again = new WebStore(userData, embeddedDir, 1);
    await again.init();
    expect(again.current.id).toBe(newer.id);

    // A failed release is never selected again; the embedded layer is served.
    await again.markFailed(newer.id);
    expect(again.current.embedded).toBe(true);
    await again.activate(newer.id);
    expect(again.current.embedded).toBe(true);
  });

  it("ignores older, incomplete, incompatible or damaged downloaded releases", async () => {
    const { userData, embeddedDir } = setup();
    const s = new WebStore(userData, embeddedDir, 1);
    await s.init();
    const older = await addRelease(s, "0.9.0", { "index.html": "<html>0.9</html>" });
    expect((await s.activate(older.id)).embedded).toBe(true);
    const partial = await addRelease(s, "2.0.0", { "index.html": "<html>2</html>" }, { complete: false });
    expect((await s.activate(partial.id)).embedded).toBe(true);
    const future = await addRelease(s, "3.0.0", { "index.html": "<html>3</html>" }, { minShell: 2 });
    expect((await s.activate(future.id)).embedded).toBe(true);
    const damaged = await addRelease(s, "4.0.0", { "index.html": "<html>4</html>" });
    writeFileSync(s.blobPath(sha("<html>4</html>")), "short");
    expect((await s.activate(damaged.id)).embedded).toBe(true);
    // Same size, wrong content: selected, but the first read detects it.
    const swapped = await addRelease(s, "5.0.0", { "index.html": "<html>5</html>" });
    writeFileSync(s.blobPath(sha("<html>5</html>")), "<html>X</html>");
    expect((await s.activate(swapped.id)).id).toBe(swapped.id);
    await expect(s.read(s.lookup("index.html")!)).rejects.toThrow(/SHA-256/);
  });

  it("garbage-collects releases and blobs that nothing references", async () => {
    const { userData, embeddedDir } = setup();
    const s = new WebStore(userData, embeddedDir, 1);
    await s.init();
    const r1 = await addRelease(s, "1.1.0", { "index.html": "<html>1.1</html>", "assets/one.js": "one" });
    await s.activate(r1.id);
    const r2 = await addRelease(s, "1.2.0", { "index.html": "<html>1.2</html>", "assets/one.js": "one" });
    await s.activate(r2.id);
    const r3 = await addRelease(s, "1.3.0", { "index.html": "<html>1.3</html>", "assets/three.js": "three" });
    await s.activate(r3.id);
    await s.collectGarbage([]);
    // Active (1.3.0) and its predecessor (1.2.0) stay; 1.1.0 goes, its unique blob too.
    expect([...s.records.keys()].sort()).toEqual([r2.id, r3.id].sort());
    const blobs = readdirSync(s.blobsDir);
    expect(blobs).toContain(sha("one"));
    expect(blobs).not.toContain(sha("<html>1.1</html>"));
  });

  it("compares releases by version, then by date for a same-version redeploy", () => {
    const a = { version: "1.10.0", build: "a", released: "2026-01-01" };
    expect(isNewer(a, { version: "1.9.9", build: "b", released: "2027-01-01" })).toBe(true);
    expect(isNewer({ ...a, build: "c", released: "2026-02-01" }, a)).toBe(true);
    expect(isNewer(a, a)).toBe(false);
    expect(isNewer({ ...a, version: "1.0.0" }, a)).toBe(false);
  });
});
