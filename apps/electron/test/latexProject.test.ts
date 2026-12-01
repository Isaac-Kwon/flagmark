// Main .tex detection and safe writes for the desktop one-click (spec §10.8).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { embedFile } from "../../../packages/merge/src/pdf";
import { COMMENTS_HEADER, LatexMemory, detectMain, loadProject, readCommentsFile, writeCommentsFile, writeEdits } from "../src/latexProject";

const FIX = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/synctex");
const PDF = readFileSync(join(FIX, "main.pdf"));
const MAIN = readFileSync(join(FIX, "src/main.tex"), "utf8");
const INTRO = readFileSync(join(FIX, "src/ch/intro.tex"), "utf8");

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A project folder: main.tex + ch/intro.tex, plus the given extra files (path -> content). */
function project(extra: Record<string, string | Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-latex-"));
  dirs.push(dir);
  const put = (rel: string, data: string | Buffer) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), data);
  };
  put("main.tex", MAIN);
  put("ch/intro.tex", INTRO);
  for (const [k, v] of Object.entries(extra)) put(k, v);
  return dir;
}

const synctex = (inputs: string[]) => gzipSync(Buffer.from(["SyncTeX Version:1", ...inputs.map((p, i) => `Input:${i + 1}:${p}`), "Output:pdf", ""].join("\n")));

describe("detectMain", () => {
  it("takes the first input of <pdf>.synctex.gz when it exists on this machine", () => {
    const dir = project();
    writeFileSync(join(dir, "paper.pdf"), PDF);
    writeFileSync(join(dir, "paper.synctex.gz"), synctex([join(dir, "main.tex"), join(dir, "ch/intro.tex"), "/usr/local/texlive/2025/texmf-dist/tex/latex/base/article.cls"]));
    expect(detectMain(join(dir, "paper.pdf"))).toEqual({ main: join(dir, "main.tex"), how: "synctex" });
  });

  it("resolves a SyncTeX built elsewhere through its relative inputs, also from latexmk's -outdir", () => {
    const dir = project({ "build/main.pdf": PDF });
    writeFileSync(join(dir, "build/main.synctex.gz"), synctex(["/home/author/project/./main.tex", "/home/author/project/./ch/intro.tex"]));
    expect(detectMain(join(dir, "build/main.pdf"))).toEqual({ main: join(dir, "main.tex"), how: "synctex" });
    // the committed fixture (paths rewritten to /home/author/project) works the same way
    const dir2 = project({ "out.pdf": PDF, "out.synctex.gz": readFileSync(join(FIX, "main.synctex.gz")) });
    expect(detectMain(join(dir2, "out.pdf"))?.main).toBe(join(dir2, "main.tex"));
  });

  it("uses latexmk's .fls (PWD + first INPUT)", () => {
    const dir = project({ "build/paper.pdf": PDF });
    writeFileSync(join(dir, "build/paper.fls"), `PWD ${dir}\nINPUT /usr/local/texlive/2025/texmf.cnf\nINPUT ./main.tex\nINPUT ./ch/intro.tex\nOUTPUT build/paper.pdf\n`);
    expect(detectMain(join(dir, "build/paper.pdf"))).toEqual({ main: join(dir, "main.tex"), how: "fls" });
  });

  it("uses the embedded reviewable-map.json sources", () => {
    const map = JSON.stringify({ reviewable: 1, doc: "main", granularity: "paragraph", boxes: [], sources: ["main.tex", "ch/intro.tex"] });
    const pdf = embedFile(new Uint8Array(PDF), "reviewable-map.json", new TextEncoder().encode(map)).bytes;
    const dir = project({ "dist/final.pdf": Buffer.from(pdf) });
    expect(detectMain(join(dir, "dist/final.pdf"))).toEqual({ main: join(dir, "main.tex"), how: "map" });
  });

  it("falls back to <pdf name>.tex, then to the only main-looking .tex of the folder", () => {
    const dir = project({ "main.pdf": PDF });
    expect(detectMain(join(dir, "main.pdf"))).toEqual({ main: join(dir, "main.tex"), how: "name" });
    const dir2 = project({ "thesis-v3.pdf": PDF, "notes.tex": "just notes\n" });
    expect(detectMain(join(dir2, "thesis-v3.pdf"))).toEqual({ main: join(dir2, "main.tex"), how: "single" });
    const dir3 = project({ "x.pdf": PDF, "other.tex": "\\documentclass{article}\n" });
    expect(detectMain(join(dir3, "x.pdf"))).toBeNull();
  });

  it("prefers a remembered choice that still exists", () => {
    const dir = project({ "main.pdf": PDF, "alt/root.tex": MAIN });
    expect(detectMain(join(dir, "main.pdf"), { remembered: join(dir, "alt/root.tex") })).toEqual({ main: join(dir, "alt/root.tex"), how: "remembered" });
    expect(detectMain(join(dir, "main.pdf"), { remembered: join(dir, "gone.tex") })?.how).toBe("name");
    const mem = new LatexMemory(join(dir, "mem.json"));
    mem.set(join(dir, "main.pdf"), join(dir, "alt/root.tex"));
    mem.set("sha256:abc", join(dir, "main.tex"));
    const again = new LatexMemory(join(dir, "mem.json"));
    expect(again.get(join(dir, "main.pdf"))).toBe(join(dir, "alt/root.tex"));
    expect(again.get("sha256:abc")).toBe(join(dir, "main.tex"));
  });
});

describe("loadProject / writes", () => {
  it("loads the include graph with relative keys; files outside the folder are read-only", async () => {
    const dir = project({ "shared/macros.tex": "\\newcommand\\x{x}\n" });
    const sub = join(dir, "paper");
    mkdirSync(join(sub, "ch"), { recursive: true });
    writeFileSync(join(sub, "main.tex"), MAIN.replace("\\begin{document}", "\\input{../shared/macros}\n\\begin{document}"));
    writeFileSync(join(sub, "ch/intro.tex"), INTRO);
    const p = await loadProject(join(sub, "main.tex"));
    expect(p.data.main).toBe("main.tex");
    expect(p.data.files.map((f) => [f.key, f.writable]).sort()).toEqual([
      ["../shared/macros.tex", false],
      ["ch/intro.tex", true],
      ["main.tex", true],
    ]);
    expect(p.data.git.repo).toBe(false);
  });

  it("writes only loaded files that did not change since, with .bak outside git", async () => {
    const dir = project();
    const p = await loadProject(join(dir, "main.tex"));
    const intro = p.data.files.find((f) => f.key === "ch/intro.tex")!;
    expect(writeEdits(p, [{ key: "../escape.tex", original: "", updated: "x" }])).toMatchObject({ ok: false, code: "forbidden" });
    writeFileSync(join(dir, "ch/intro.tex"), INTRO + "% edited meanwhile\n");
    expect(writeEdits(p, [{ key: "ch/intro.tex", original: intro.text, updated: "new" }])).toMatchObject({ ok: false, code: "changed" });
    writeFileSync(join(dir, "ch/intro.tex"), INTRO);
    expect(writeEdits(p, [{ key: "ch/intro.tex", original: intro.text, updated: "new\n" }])).toEqual({ ok: true, written: 1, backups: true });
    expect(readFileSync(join(dir, "ch/intro.tex"), "utf8")).toBe("new\n");
    expect(readFileSync(join(dir, "ch/intro.tex.bak"), "utf8")).toBe(INTRO);
  });

  it("creates and replaces only its own comments file", async () => {
    const dir = project({ "mine.tex": "my own notes\n" });
    const p = await loadProject(join(dir, "main.tex"));
    const text = `${COMMENTS_HEADER} (generated by PDF Reviewer). Safe to edit or delete.\n\\ReviewableCommentsFile{1}{a.pdf}{}\n`;
    expect(writeCommentsFile(p, "main-review.tex", text, null)).toMatchObject({ ok: true });
    expect(readCommentsFile(p, "main-review.tex")).toBe(text);
    // stale `original` -> refused; current -> replaced
    expect(writeCommentsFile(p, "main-review.tex", text + "%2\n", null)).toMatchObject({ ok: false, code: "changed" });
    expect(writeCommentsFile(p, "main-review.tex", text + "%2\n", text)).toMatchObject({ ok: true });
    // never a source, a file the user wrote, a path, or non-comments content
    expect(writeCommentsFile(p, "main.tex", text, MAIN)).toMatchObject({ ok: false, code: "forbidden" });
    expect(writeCommentsFile(p, "mine.tex", text, "my own notes\n")).toMatchObject({ ok: false, code: "forbidden" });
    expect(writeCommentsFile(p, "../x.tex", text, null)).toMatchObject({ ok: false, code: "forbidden" });
    expect(writeCommentsFile(p, "x.tex", "\\input{evil}\n", null)).toMatchObject({ ok: false, code: "forbidden" });
    expect(existsSync(join(dir, "x.tex"))).toBe(false);
  });
});
