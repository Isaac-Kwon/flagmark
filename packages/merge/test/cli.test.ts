import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { materializeProject, reviewText, snapshotBytes } from "./helpers";

function run(argv: string[], cwd: string) {
  let out = "";
  let err = "";
  const code = main(argv, { cwd, stdout: (s) => (out += s), stderr: (s) => (err += s) });
  return { code, out, err };
}

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function fresh(): { dir: string; review: string } {
  const dir = materializeProject();
  dirs.push(dir);
  const review = join(dir, "review.md");
  writeFileSync(review, reviewText());
  return { dir, review };
}

const hasGit = spawnSync("git", ["--version"]).status === 0;

describe("reviewable-merge CLI", () => {
  it("--dry-run prints a unified diff and writes nothing", () => {
    const { dir, review } = fresh();
    const before = snapshotBytes(dir);
    const r = run([review, "--main", "main.tex", "--dry-run"], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("--- a/chapters/ch1.tex");
    expect(r.out).toContain("+% >>> review ");
    expect(r.out).toMatch(/\[dry run\] Merge report: 11 comments - placed 8, replaced 0, skipped 0, unplaced 3/);
    expect(snapshotBytes(dir)).toEqual(before);
  });

  it("merges outside git (with .bak) and --remove restores the files byte for byte", () => {
    const { dir, review } = fresh();
    const before = snapshotBytes(dir);
    const m = run([review, "--main", "main.tex"], dir);
    expect(m.code).toBe(0);
    expect(m.out).toContain("Unplaced (add these by hand):");
    expect(m.out).toContain("candidates: chapters/ch1.tex:");
    expect(existsSync(join(dir, "chapters/crlf.tex.bak"))).toBe(true);
    const merged = snapshotBytes(dir);
    expect(merged.get(resolve(dir, "chapters/crlf.tex").replace(/\\/g, "/"))).not.toBe(before.get(resolve(dir, "chapters/crlf.tex").replace(/\\/g, "/")));
    // the .bak files hold the originals
    expect(readFileSync(join(dir, "chapters/bom.tex.bak")).toString("hex")).toBe(before.get(resolve(dir, "chapters/bom.tex").replace(/\\/g, "/")));

    const rm = run(["--remove", "--main", "main.tex"], dir);
    expect(rm.code).toBe(0);
    expect(rm.out).toContain("Removed 8 review block(s)");
    for (const [p, hex] of before) expect(snapshotBytes(dir).get(p)).toBe(hex);
  });

  it("--remove --id removes a single block", () => {
    const { dir, review } = fresh();
    run([review, "--main", "main.tex"], dir);
    const text = readFileSync(join(dir, "chapters/ch1.tex"), "utf8");
    const id = /% >>> review (\S+)/.exec(text)![1];
    const rm = run(["--remove", "--id", id, "--main", "main.tex"], dir);
    expect(rm.out).toContain("Removed 1 review block(s)");
    expect(readFileSync(join(dir, "chapters/ch1.tex"), "utf8")).not.toContain(`review ${id}`);
  });

  it("accepts --mark (marks need the reviewable package; see mark.test.ts)", () => {
    const { dir, review } = fresh();
    const r = run([review, "--main", "main.tex", "--mark", "--dry-run"], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("does not load the reviewable package");
  });

  it("reports usage errors", () => {
    const { dir } = fresh();
    expect(run([], dir).code).toBe(2);
    expect(run(["x.md"], dir).code).toBe(2);
    expect(run(["x.md", "--main", "nope.tex"], dir).code).toBe(1);
    expect(run(["--bogus"], dir).code).toBe(2);
  });

  it.skipIf(!hasGit)("aborts on a dirty git working tree unless --force; no .bak inside git", () => {
    const { dir, review } = fresh();
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: dir, stdio: "ignore" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-q", "-m", "init", "--no-verify");
    writeFileSync(join(dir, "scratch.txt"), "dirty");
    const blocked = run([review, "--main", "main.tex"], dir);
    expect(blocked.code).toBe(1);
    expect(blocked.err).toContain("uncommitted changes");
    expect(readFileSync(join(dir, "chapters/ch1.tex"), "utf8")).not.toContain("review ");
    const forced = run([review, "--main", "main.tex", "--force"], dir);
    expect(forced.code).toBe(0);
    expect(readFileSync(join(dir, "chapters/ch1.tex"), "utf8")).toContain("% >>> review ");
    expect(existsSync(join(dir, "chapters/ch1.tex.bak"))).toBe(false);
    // dry-run is allowed on a dirty tree
    expect(run([review, "--main", "main.tex", "--dry-run"], dir).code).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Optional: the merged document still compiles (skipped when TeX Live is not available).

function hasTool(name: string): boolean {
  return spawnSync(name, ["--version"], { stdio: "ignore", shell: false }).status === 0;
}

function compile(dir: string): boolean {
  const r = spawnSync("xelatex", ["-interaction=nonstopmode", "-halt-on-error", "main.tex"], { cwd: dir, stdio: "ignore", timeout: 120000 });
  return r.status === 0;
}

describe("merged document compiles", () => {
  const tex = hasTool("xelatex");
  it.skipIf(!tex)("xelatex builds the project before and after merging, and after removing", { timeout: 300000 }, (ctx) => {
    const { dir, review } = fresh();
    if (!compile(dir)) ctx.skip(); // fonts or packages missing on this machine: nothing to compare against
    expect(run([review, "--main", "main.tex"], dir).code).toBe(0);
    expect(compile(dir)).toBe(true);
    expect(run(["--remove", "--main", "main.tex"], dir).code).toBe(0);
    expect(compile(dir)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Built bundle (only when `npm run build -w packages/merge` was run)

const bin = resolve(fileURLToPath(new URL("../bin/reviewable-merge.js", import.meta.url)));
const built = existsSync(resolve(fileURLToPath(new URL("../dist/bin.js", import.meta.url))));
describe("built bundle", () => {
  it.skipIf(!built)("runs under plain node", () => {
    const r = spawnSync(process.execPath, [bin, "--version"], { encoding: "utf8" });
    expect(r.stdout.trim()).toBe("0.2.0");
  });
});
