import { describe, expect, it } from "vitest";
import { normalizeQuote, normalizeTex, WILD } from "../src/normalize";
import { buildGraph, findIncludeRefs, normPath } from "../src/graph";
import { findBlocks, planMerge, planRemove } from "../src/merge";
import type { FileSet, MergeReport } from "../src/merge";
import { unifiedDiff } from "../src/diff";
import { sha256Hex } from "../src/sha256";
import { applyEdits, loadTree, materializeProject, reviewText } from "./helpers";

describe("sha256", () => {
  it("matches known vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("a".repeat(1000))).toBe("41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
  });
});

describe("normalization table", () => {
  const tex = (s: string) => normalizeTex(s).text;
  it("strips comments, commands and markup on the TeX side", () => {
    expect(tex("A \\emph{b} \\textbf{c}~d % hidden\n  e")).toBe("A b c d e");
    expect(tex("foo%\n   bar")).toBe("foobar");
    expect(tex("100\\% of R\\&D, a\\_b")).toBe(`${WILD}% of R&D, a_b`);
    expect(tex("pages 3--5 and wait---what ``quoted'' text")).toBe(`pages ${WILD} and wait—what “quoted” text`);
    expect(tex("approx\\-imation")).toBe("approximation");
    expect(tex("\\section{Intro}\\label{s:a}\nText")).toBe("Intro Text");
  });
  it("turns math, refs and cites into wildcards", () => {
    expect(tex("so $a+b$ and \\(c\\) and \\[d\\] end")).toBe(`so ${WILD} and ${WILD} and ${WILD} end`);
    expect(tex("see Section~\\ref{x} and \\eqref{y} in~\\cite{a,b}.")).toBe(`see Section ${WILD} and (${WILD}) in ${WILD}.`);
    expect(tex("\\begin{equation}a=b\\end{equation} after")).toBe(`${WILD} after`);
    expect(tex("\\begin{figure}[ht]\\includegraphics{a}\\caption{Cap}\\end{figure}")).toBe("Cap");
  });
  it("keeps verbatim content literally", () => {
    expect(tex("\\begin{verbatim}\n\\emph{x}   % y\n\\end{verbatim}")).toBe("\\emph{x} % y");
  });
  it("maps normalized offsets back to the source", () => {
    const src = "ab\ncd \\emph{ef}";
    const n = normalizeTex(src);
    expect(n.text).toBe("ab cd ef");
    expect(src[n.pos[n.text.indexOf("c")]]).toBe("c");
    expect(src[n.pos[n.text.indexOf("e")]]).toBe("e");
  });
  it("normalizes the quote side", () => {
    expect(normalizeQuote("approx-\nimation of the\nsignal")).toBe("approximation of the signal");
    expect(normalizeQuote("approx- imation of the signal")).toBe("approximation of the signal");
    expect(normalizeQuote("a low- power design", "keep")).toBe("a low-power design");
    expect(normalizeQuote("low-\npower design", "keep")).toBe("low-power design");
    expect(normalizeQuote("the \uFB01rst e\uFB03cient \u201Cx\u201D")).toBe("the first efficient “x”");
    expect(normalizeQuote("as shown in prior work [1, 2]. See Section 3.")).toBe(`as shown in prior work ${WILD}. See Section ${WILD}.`);
    expect(normalizeQuote("Equation (1)")).toBe(`Equation (${WILD})`);
    expect(normalizeQuote("문장\n을 포함")).toBe(normalizeTex("문장을 포함").text);
  });
  it("tex and quote agree on a rendered sentence", () => {
    const t = tex("The \\emph{first} e\\-fficient~method (see~\\cite{k}) uses 3--5 steps---really.");
    const q = normalizeQuote("The first efficient method (see [4]) uses 3–5 steps—really.");
    expect(t).toBe(q);
  });
});

describe("source graph", () => {
  it("finds include commands outside comments", () => {
    const refs = findIncludeRefs("\\input{a}\n% \\input{b}\n\\include{c} \\subfile{d}\n\\import{dir/}{e}\n\\input f");
    expect(refs.map((r) => r.args.join("|"))).toEqual(["a", "c", "d", "dir/|e", "f"]);
  });
  it("expands includes in document order and skips files outside the graph", () => {
    const texts = new Map([
      ["/p/main.tex", "A\\input{ch/one}B\\input{ch/two.tex}C"],
      ["/p/ch/one.tex", "1"],
      ["/p/ch/two.tex", "2"],
      ["/p/old.tex", "x"],
    ]);
    const g = buildGraph(texts, "/p/main.tex");
    expect(g.order).toEqual(["/p/main.tex", "/p/ch/one.tex", "/p/ch/two.tex"]);
    expect(g.segments.map((s) => s.file)).toEqual(["/p/main.tex", "/p/ch/one.tex", "/p/main.tex", "/p/ch/two.tex", "/p/main.tex"]);
  });
});

describe("unified diff", () => {
  it("shows insertions with context", () => {
    const d = unifiedDiff("a.tex", "1\n2\n3\n4\n5\n6\n7\n8\n", "1\n2\n3\nX\n4\n5\n6\n7\n8\n");
    expect(d).toContain("@@ -1,6 +1,7 @@");
    expect(d).toContain("+X");
    expect(unifiedDiff("a", "same", "same")).toBe("");
  });
});

// ---------------------------------------------------------------------------

function project() {
  const dir = materializeProject();
  const files = loadTree(dir);
  const main = normPath(dir + "/main.tex");
  return { dir, files, main };
}

describe("planMerge on the fixture project", () => {
  const { files, main, dir } = project();
  const plan = planMerge(reviewText(), files, { main });
  const after = applyEdits(files, plan.edits);
  const ch1 = normPath(dir + "/chapters/ch1.tex");
  const crlf = normPath(dir + "/chapters/crlf.tex");
  const bom = normPath(dir + "/chapters/bom.tex");
  const ko = normPath(dir + "/chapters/ko.tex");
  const old = normPath(dir + "/old/backup.tex");

  /** The comment block of the n-th occurrence order in `path` must sit directly above `needle`. */
  const blockAbove = (path: string, needle: string): string[] => {
    const lines = after.get(path)!.text.replace(/^\uFEFF/, "").split(/\r?\n/);
    const i = lines.findIndex((l) => l.includes(needle) && !l.startsWith("%"));
    expect(i).toBeGreaterThan(0);
    expect(lines[i - 1]).toMatch(/^% <<< review /);
    let s = i - 1;
    while (!lines[s].startsWith("% >>> review ")) s--;
    return lines.slice(s, i);
  };

  it("counts placed and unplaced comments", () => {
    const r = plan.report;
    expect(r.placed.length).toBe(8);
    expect(r.replaced.length + r.skipped.length).toBe(0);
    expect(r.unplaced.map((u) => u.page)).toEqual([4, 5, 6]);
    expect(r.files).toEqual([main, ch1, crlf, bom, ko]); // old/ is not in the graph
  });

  it("places a src-hinted comment above its line with the block format", () => {
    const b = blockAbove(ch1, "The effect of ligatures");
    expect(b[0]).toMatch(/^% >>> review 홍길동-p1-l3-[0-9a-f]{6} 2026-12-03$/);
    expect(b[1]).toBe("% > The effect of ligatures and emphasis should be");
    expect(b[2]).toBe("% > handled gracefully by the matcher here.");
    expect(b[3]).toBe('% Rephrase: "handled gracefully" is vague.');
    expect(b[4]).toMatch(/^% <<< review 홍길동-p1-l3-/);
  });

  it("moves comments out of verbatim environments", () => {
    const b = blockAbove(ch1, "\\begin{verbatim}");
    expect(b[1]).toBe("% > The verbatim block contains a sentence that is");
    const lines = after.get(ch1)!.text.split("\n");
    const v = lines.findIndex((l) => l.startsWith("\\begin{verbatim}"));
    const e = lines.findIndex((l) => l.startsWith("\\end{verbatim}"));
    expect(lines.slice(v, e).some((l) => l.startsWith("%"))).toBe(false);
  });

  it("uses wildcards for math, ref and cite and joins hyphenated words", () => {
    expect(blockAbove(ch1, "The quantity").length).toBeGreaterThan(2);
    expect(blockAbove(ch1, "We characterize an approx").some((l) => l.startsWith("% > imation"))).toBe(true);
  });

  it("narrows an ambiguous quote by the document order of its neighbours", () => {
    blockAbove(ch1, "The shared sentence");
    expect(after.get(crlf)!.text).not.toMatch(/% >>> review [^\n]*\r?\n% > The shared/);
    const item = plan.report.placed.find((p) => p.page === 2)!;
    expect(item.how).toBe("order");
    expect(item.file).toBe(ch1);
  });

  it("keeps CRLF and BOM", () => {
    const c = after.get(crlf)!.text;
    expect(c.split("\n").filter((l) => l !== "" && !l.endsWith("\r")).length).toBe(0);
    expect(c).toContain("% >>> review");
    const b = after.get(bom)!.text;
    expect(b.charCodeAt(0)).toBe(0xfeff);
    expect(b.indexOf("\uFEFF", 1)).toBe(-1);
    expect(b).toContain("% >>> review");
    // LF file stays LF
    expect(after.get(ch1)!.text).not.toContain("\r");
  });

  it("never touches files outside the graph", () => {
    expect(plan.edits.map((e) => e.path)).not.toContain(old);
  });

  it("reports unplaced comments with reasons and candidates", () => {
    const [absent, dup, page] = plan.report.unplaced;
    expect(absent.reason).toMatch(/not found/);
    expect(dup.reason).toMatch(/ambiguous/);
    expect(dup.candidates.map((c) => c.file).sort()).toEqual([ch1, bom].sort());
    expect(dup.candidates.every((c) => c.line > 0)).toBe(true);
    expect(page.reason).toMatch(/page comment/);
    expect(page.id).toMatch(/-p6-page$/);
  });

  it("merge then remove restores every file byte for byte", () => {
    const removed = planRemove(after, undefined, { main });
    const restored = applyEdits(after, removed.edits);
    for (const [p, f] of files) expect(restored.get(p)!.text).toBe(f.text);
    expect(removed.report.removed.length).toBe(8);
  });

  it("removes only the requested ids", () => {
    const id = plan.report.placed[0].id;
    const removed = planRemove(after, [id, "nope"], { main });
    expect(removed.report.removed.map((r) => r.id)).toEqual([id]);
    expect(removed.report.notFound).toEqual(["nope"]);
    const left = applyEdits(after, removed.edits);
    let n = 0;
    for (const f of left.values()) n += findBlocks(f.text.split(/(?<=\n)/)).length;
    expect(n).toBe(7);
  });

  it("re-merging the same review skips everything", () => {
    const again = planMerge(reviewText(), after, { main });
    expect(again.edits).toEqual([]);
    expect(again.report.skipped.length).toBe(8);
    expect(again.report.placed.length + again.report.replaced.length).toBe(0);
  });

  it("re-merging an edited comment replaces only that block", () => {
    const edited = reviewText().replace("Code sample needs a caption.", "Code sample needs a caption and a label.");
    const again = planMerge(edited, after, { main });
    expect(again.report.replaced.length).toBe(1);
    expect(again.report.skipped.length).toBe(7);
    expect(again.edits.map((e) => e.path)).toEqual([ch1]);
    const next = applyEdits(after, again.edits);
    const a = after.get(ch1)!.text.split("\n");
    const b = next.get(ch1)!.text.split("\n");
    expect(b.length).toBe(a.length);
    expect(b.filter((l, i) => l !== a[i])).toEqual(["% Code sample needs a caption and a label."]);
    // and removing still restores the originals
    const restored = applyEdits(next, planRemove(next, undefined, { main }).edits);
    for (const [p, f] of files) expect(restored.get(p)!.text).toBe(f.text);
  });

  it("refuses to write non-UTF-8 files and reports the comment as unplaced", () => {
    const bad: FileSet = new Map(files);
    bad.set(crlf, { ...files.get(crlf)!, writable: false });
    const p = planMerge(reviewText(), bad, { main });
    expect(p.edits.map((e) => e.path)).not.toContain(crlf);
    expect(p.report.unplaced.some((u) => /not valid UTF-8/.test(u.reason))).toBe(true);
  });

  it("works without history (no date) and places the Korean quote across a line break", () => {
    const noHist = reviewText().split("---\n## Export history")[0];
    const p = planMerge(noHist, files, { main });
    expect(p.report.placed[0].id).toMatch(/^anon-p1-l3-/);
    expect(p.edits[0].updated).toMatch(/% >>> review anon-p1-l3-[0-9a-f]{6}\n/);
    const k = after.get(ko)!.text.split("\n");
    const at = k.findIndex((l) => l.startsWith("본 보고서는"));
    expect(k[at - 1]).toMatch(/^% <<< review /);
  });
});
