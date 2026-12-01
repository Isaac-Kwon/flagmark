import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { normPath } from "../src/graph";
import { loadsReviewable, markAllowed, scanContext } from "../src/mark";
import { findBlocks, planMerge, planRemove } from "../src/merge";
import type { FileSet } from "../src/merge";
import { applyEdits, loadTree, materializeProject, reviewText, snapshotBytes } from "./helpers";

const STY = resolve(fileURLToPath(new URL("../../../latex/reviewable/reviewable.sty", import.meta.url)));

describe("mark context", () => {
  const at = (text: string, marker = "@@") => {
    const i = text.indexOf(marker);
    return markAllowed(scanContext(text.replace(marker, ""), i));
  };
  it("allows the document body and lists only", () => {
    expect(at("\\documentclass{article}\n@@\\begin{document}\nx\n\\end{document}")).toBe(false);
    expect(at("\\begin{document}\nText\n@@More\n\\end{document}")).toBe(true);
    expect(at("\\begin{document}\n\\begin{itemize}\n\\item a\n@@\\item b\n\\end{itemize}")).toBe(true);
    expect(at("\\begin{document}\n\\begin{enumerate}\\begin{description}\n@@x")).toBe(true);
    expect(at("\\begin{document}\n\\begin{figure}\n@@x\n\\end{figure}")).toBe(false);
    expect(at("\\begin{document}\n\\begin{tabular}{l}\n@@x")).toBe(false);
    expect(at("\\begin{document}\n\\begin{figure}x\\end{figure}\n@@y")).toBe(true);
  });
  it("refuses braces, math and verbatim", () => {
    expect(at("\\begin{document}\n\\footnote{a\n@@b}")).toBe(false);
    expect(at("\\begin{document}\n\\[ a\n@@b \\]")).toBe(false);
    expect(at("\\begin{document}\n$$ a\n@@b $$")).toBe(false);
    expect(at("\\begin{document}\n$a\n@@b$")).toBe(false);
    expect(at("\\begin{document}\n$a$ and \\(b\\) and \\[c\\]\n@@d")).toBe(true);
    expect(at("\\begin{document}\n\\begin{verbatim}\n\\begin{figure}{\n\\end{verbatim}\n@@x")).toBe(true);
    expect(at("\\begin{document}\n\\verb|{|\n% {\n\\{\n@@x")).toBe(true);
  });
  it("detects \\usepackage{reviewable}", () => {
    expect(loadsReviewable("\\usepackage{reviewable}")).toBe(true);
    expect(loadsReviewable("\\usepackage[mode=final]{amsmath, reviewable}")).toBe(true);
    expect(loadsReviewable("% \\usepackage{reviewable}\n\\usepackage{reviewablex}")).toBe(false);
    expect(loadsReviewable("\\RequirePackage{reviewable}")).toBe(true);
  });
});

function projectWith(load: boolean) {
  const dir = materializeProject();
  if (load) {
    const p = join(dir, "main.tex");
    writeFileSync(p, readFileSync(p, "utf8").replace("\\usepackage{amsmath}", "\\usepackage{amsmath}\n\\usepackage{reviewable}"));
  }
  return { dir, files: loadTree(dir), main: normPath(dir + "/main.tex") };
}

describe("planMerge with mark", () => {
  it("warns and inserts no marks when the main file does not load reviewable", () => {
    const { files, main } = projectWith(false);
    const plan = planMerge(reviewText(), files, { main, mark: true });
    expect(plan.report.warnings.some((w) => /does not load the reviewable package/.test(w))).toBe(true);
    for (const e of plan.edits) expect(e.updated).not.toContain("\\reviewmark");
  });

  const { files, main, dir } = projectWith(true);
  const plan = planMerge(reviewText(), files, { main, mark: true });
  const after = applyEdits(files, plan.edits);

  it("adds a mark line right after each inserted block where allowed", () => {
    expect(plan.report.placed.length).toBe(8);
    const marked = plan.report.placed.filter((p) => p.mark === true);
    expect(marked.length).toBeGreaterThan(0);
    for (const p of marked) {
      const lines = after.get(p.file)!.text.replace(/^\uFEFF/, "").split(/\r?\n/);
      const end = lines.indexOf(`% <<< review ${p.id}`);
      expect(end).toBeGreaterThan(0);
      expect(lines[end + 1]).toBe(`\\reviewmark{${p.id}}%`);
    }
    // CRLF files get CRLF mark lines
    const crlf = after.get(normPath(dir + "/chapters/crlf.tex"))!.text;
    expect(crlf.split("\n").filter((l) => l !== "" && !l.endsWith("\r")).length).toBe(0);
  });

  it("does not mark inside environments that are not allowed", () => {
    const texts = new Map(files);
    const ch1 = normPath(dir + "/chapters/ch1.tex");
    const t = files.get(ch1)!.text.replace(
      "The quantity $x^2 + y^2$",
      "\\begin{figure}\nThe quantity $x^2 + y^2$",
    ).replace("\\begin{equation}\\label{eq:one}", "\\end{figure}\n\\begin{equation}\\label{eq:one}");
    texts.set(ch1, { text: t });
    const p = planMerge(reviewText(), texts as FileSet, { main, mark: true });
    const inFig = p.report.placed.filter((x) => x.mark === "inside figure");
    expect(inFig.length).toBe(2); // the quantity and the shared sentence
    const text = p.edits.find((e) => e.path === ch1)!.updated;
    expect(text).not.toContain(`\\reviewmark{${inFig[0].id}}`);
    expect(text).toContain(`% <<< review ${inFig[0].id}`);
  });

  it("finds the mark line as part of the block, and remove restores every file byte for byte", () => {
    for (const f of after.values()) {
      const lines = f.text.split(/(?<=\n)/);
      for (const b of findBlocks(lines)) if (b.mark !== undefined) expect(lines[b.mark]).toMatch(/^\\reviewmark\{/);
    }
    const removed = planRemove(after, undefined, { main });
    const restored = applyEdits(after, removed.edits);
    for (const [p, f] of files) expect(restored.get(p)!.text).toBe(f.text);
    // removing single ids also takes their marks
    const one = plan.report.placed.find((p) => p.mark === true)!;
    const left = applyEdits(after, planRemove(after, [one.id], { main }).edits);
    for (const f of left.values()) expect(f.text).not.toContain(`\\reviewmark{${one.id}}`);
  });

  it("re-merging skips blocks that already have marks; a changed comment keeps its mark", () => {
    const again = planMerge(reviewText(), after, { main, mark: true });
    expect(again.edits).toEqual([]);
    const edited = reviewText().replace("Code sample needs a caption.", "Code sample needs a caption and a label.");
    const next = applyEdits(after, planMerge(edited, after, { main, mark: true }).edits);
    const restored = applyEdits(next, planRemove(next, undefined, { main }).edits);
    for (const [p, f] of files) expect(restored.get(p)!.text).toBe(f.text);
  });
});

// ---------------------------------------------------------------------------
// CLI and compilation

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function run(argv: string[], cwd: string) {
  let out = "";
  let err = "";
  const code = main(argv, { cwd, stdout: (s) => (out += s), stderr: (s) => (err += s) });
  return { code, out, err };
}

describe("reviewable-merge --mark", () => {
  it("reports marks in the dry run", () => {
    const { dir } = projectWith(true);
    dirs.push(dir);
    writeFileSync(join(dir, "review.md"), reviewText());
    const r = run(["review.md", "--main", "main.tex", "--mark", "--dry-run"], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("+\\reviewmark{");
    expect(r.out).toContain("[mark]");
  });

  it("warns without the package", () => {
    const { dir } = projectWith(false);
    dirs.push(dir);
    writeFileSync(join(dir, "review.md"), reviewText());
    const r = run(["review.md", "--main", "main.tex", "--mark", "--dry-run"], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("does not load the reviewable package");
    expect(r.out).not.toContain("+\\reviewmark{");
  });

  const tex = spawnSync("xelatex", ["--version"], { stdio: "ignore" }).status === 0;
  it.skipIf(!tex)("the marked document compiles with reviewable.sty; --remove restores it", { timeout: 300000 }, (ctx) => {
    const { dir } = projectWith(true);
    dirs.push(dir);
    copyFileSync(STY, join(dir, "reviewable.sty"));
    writeFileSync(join(dir, "review.md"), reviewText());
    const compile = () =>
      spawnSync("xelatex", ["-interaction=nonstopmode", "-halt-on-error", "main.tex"], { cwd: dir, stdio: "ignore", timeout: 120000 }).status === 0;
    if (!compile()) ctx.skip(); // fonts or packages missing on this machine
    const before = snapshotBytes(dir);
    expect(run(["review.md", "--main", "main.tex", "--mark"], dir).code).toBe(0);
    expect(readFileSync(join(dir, "chapters/ch1.tex"), "utf8")).toContain("\\reviewmark{");
    expect(compile()).toBe(true);
    expect(run(["--remove", "--main", "main.tex"], dir).code).toBe(0);
    const now = snapshotBytes(dir);
    for (const p of [...before.keys()].filter((k) => /\.tex$/.test(k))) expect(now.get(p)).toBe(before.get(p));
  });
});
