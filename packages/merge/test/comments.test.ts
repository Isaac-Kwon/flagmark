// Comments file for reviewable.sty's `comments=` option (spec §10.4a, §10.7): same placement as a merge, the sources
// are never changed.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { normPath } from "../src/graph";
import { formatCommentsFile, planCommentsFile, planMerge, texEscape } from "../src/merge";
import { loadTree, materializeProject, reviewText, snapshotBytes } from "./helpers";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function project(): string {
  const dir = materializeProject();
  dirs.push(dir);
  return dir;
}

describe("planCommentsFile", () => {
  it("places the same comments as a merge, labels them in review order and lists every comment", () => {
    const dir = project();
    const files = loadTree(dir);
    const mainKey = normPath(join(dir, "main.tex"));
    const plan = planCommentsFile(reviewText(), files, { main: mainKey });
    const merge = planMerge(reviewText(), files, { main: mainKey });

    // Every comment of the review is in the file, numbered R1..Rn.
    const total = merge.report.placed.length + merge.report.unplaced.length;
    expect(plan.entries.length).toBe(total);
    expect(plan.entries.map((e) => e.label)).toEqual(plan.entries.map((_, i) => `R${i + 1}`));
    // Review order: pages ascending.
    const pages = plan.entries.map((e) => e.page);
    expect([...pages].sort((a, b) => a - b)).toEqual(pages);

    // Same placed set as the merge; positions agree (the merge may move a block up to a verbatim \begin).
    const placed = plan.entries.filter((e) => e.file !== null);
    expect(new Set(placed.map((e) => e.id))).toEqual(new Set(merge.report.placed.map((p) => p.id)));
    for (const e of placed) {
      const m = merge.report.placed.find((p) => p.id === e.id)!;
      expect(normPath(join(dir, e.file!))).toBe(m.file);
      expect(m.line).toBeLessThanOrEqual(e.line!);
      // The anchor line holds the start of the quote (whitespace/line breaks aside).
      const src = readFileSync(join(dir, e.file!), "utf8").split(/\r?\n/);
      const firstWords = e.quote.split(/\s+/).slice(0, 2).join(" ");
      expect(src.slice(e.line! - 1, e.line! + 1).join(" ")).toContain(firstWords.replace(/-$/, ""));
    }
    // Paths are relative to the main folder; no absolute path ends up in the file.
    expect(plan.text).not.toContain(normPath(dir));
    expect(plan.text).toMatch(/^% reviewable comments/);
    expect(plan.text).toContain("\\ReviewableCommentsFile{1}{main.pdf}{홍길동, Jane Doe}");
    expect(plan.text.split("\n").filter((l) => l.startsWith("\\ReviewableComment{")).length).toBe(total);
  });

  it("puts a page comment before the quotes of its page and writes it without a position", () => {
    const dir = project();
    const review = [
      "# review: main.pdf · sha256:12345678 · lineAlgo:1",
      "---",
      "[1p]",
      "Overall: the introduction is long.",
      "",
      "line 3 · src chapters/ch1.tex:3",
      "```",
      "The effect of ligatures and emphasis should be",
      "```",
      "Fine.",
      "",
      "---",
    ].join("\n");
    const plan = planCommentsFile(review, loadTree(dir), { main: normPath(join(dir, "main.tex")) });
    expect(plan.entries.map((e) => [e.label, e.quote === "" ? "page" : "quote"])).toEqual([
      ["R1", "page"],
      ["R2", "quote"],
    ]);
    expect(plan.entries[0].file).toBeNull();
    expect(plan.text).toContain("\\ReviewableComment{R1}{}{}{}{1}{}{Overall: the introduction is long.}");
    expect(plan.entries[1].file).toBe("chapters/ch1.tex");
  });

  it("escapes TeX specials, keeps paragraphs and leaves non-ASCII text alone", () => {
    expect(texEscape("50% of $x_1$ & #2 ^ ~ {a} \\b <c> |d|")).toBe(
      "50\\% of \\$x\\_1\\$ \\& \\#2 \\textasciicircum{} \\textasciitilde{} \\{a\\} \\textbackslash{}b \\textless{}c\\textgreater{} \\textbar{}d\\textbar{}",
    );
    const text = formatCommentsFile(
      [{ label: "R1", id: "x", page: 2, file: "ch 1.tex", line: 7, quote: "two\nlines", body: "첫 문단\n이어짐\n\n둘째 % 문단" }],
      { pdfName: "a_b.pdf", authors: ["홍길동"] },
    );
    expect(text).toContain("\\ReviewableCommentsFile{1}{a\\_b.pdf}{홍길동}");
    expect(text).toContain("\\ReviewableComment{R1}{ch 1.tex}{7}{7}{2}{two lines}{첫 문단 이어짐 \\par 둘째 \\% 문단}");
  });
});

describe("reviewable-merge --comments", () => {
  function run(argv: string[], cwd: string) {
    let out = "";
    let err = "";
    const code = main(argv, { cwd, stdout: (s) => (out += s), stderr: (s) => (err += s) });
    return { code, out, err };
  }

  it("writes only the comments file; every source stays byte-identical", () => {
    const dir = project();
    const review = join(dir, "review.md");
    writeFileSync(review, reviewText());
    const before = snapshotBytes(dir);
    const r = run([review, "--main", "main.tex", "--comments", "main-review.tex"], dir);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("\\usepackage[comments=main-review.tex]{reviewable}");
    const after = snapshotBytes(dir);
    const added = [...after.keys()].filter((k) => !before.has(k));
    expect(added).toEqual([normPath(join(dir, "main-review.tex"))]);
    for (const [k, v] of before) expect(after.get(k)).toBe(v);
    expect(readFileSync(join(dir, "main-review.tex"), "utf8")).toMatch(/\\ReviewableComment\{R1\}/);
  });

  it("--dry-run prints the file and writes nothing; refuses the main file and .md names", () => {
    const dir = project();
    const review = join(dir, "review.md");
    writeFileSync(review, reviewText());
    const d = run([review, "--main", "main.tex", "--comments", "out.tex", "--dry-run"], dir);
    expect(d.code).toBe(0);
    expect(d.out).toContain("\\ReviewableCommentsFile{1}");
    expect(existsSync(join(dir, "out.tex"))).toBe(false);
    expect(run([review, "--main", "main.tex", "--comments", "main.tex"], dir).code).toBe(2);
    expect(run([review, "--main", "main.tex", "--comments", "review.md"], dir).code).toBe(2);
    expect(run([review, "--main", "main.tex", "--comments", "chapters/ch1.tex"], dir).code).toBe(1);
    expect(run([review, "--main", "main.tex", "--comments", "x.tex", "--mark"], dir).code).toBe(2);
  });
});
