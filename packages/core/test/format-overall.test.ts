// Overall comment (PageNotes key 0, §4.2): written between the header line and the first page.
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { exportReview, normalizeOverallLines, parseReview } from "../src/format";
import type { PageNotes } from "../src/types";

const SHA = "a1b2c3d4" + "e".repeat(56);
const KST = 540;
const kst = (s: string) => new Date(s + "+09:00");
const notes = (obj: Record<number, string>): PageNotes => new Map(Object.entries(obj).map(([k, v]) => [Number(k), v]));

function exp(n: PageNotes, exporter = "J. Doe", now = kst("2026-12-01T14:03"), history = parseReview("").history): string {
  return exportReview({ pdfFileName: "report.pdf", pdfSha256: SHA, notes: n, history, exporter, now, tzOffsetMinutes: KST }).text;
}

/** export(import(f)) by another person: header author list + one history line change, nothing else. */
function assertRoundTrip(f: string): void {
  const p = parseReview(f);
  const all = new Map(p.pages);
  if (p.overall) all.set(0, p.overall);
  const b = exp(all, "M. Kwon", kst("2026-12-05T08:00"), p.history).split("\n");
  const fl = f.split("\n");
  expect(b[0]).toBe("# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1");
  expect(b.slice(1, -2)).toEqual(fl.slice(1, -1));
}

/** The page boundaries render as horizontal rules (markdown-it), i.e. the overall comment did not swallow them. */
function hrCount(f: string): number {
  return new MarkdownIt().parse(f, {}).filter((t) => t.type === "hr" && t.level === 0).length;
}

describe("overall comment (PageNotes key 0)", () => {
  it("is written between the header line and the first page, and parsed back", () => {
    const f = exp(notes({ 0: "\nOverall: the figures are too small.\n\n- fix axis labels\n", 2: "page two" }));
    expect(f.split("\n").slice(0, 8)).toEqual([
      "# review: report.pdf · J. Doe · sha256:a1b2c3d4 · lineAlgo:1",
      "",
      "Overall: the figures are too small.",
      "",
      "- fix axis labels",
      "",
      "---",
      "[2p]",
    ]);
    const p = parseReview(f);
    expect(p.overall).toBe("Overall: the figures are too small.\n\n- fix axis labels");
    expect([...p.pages.keys()]).toEqual([2]);
    expect(p.sha256).toBe("a1b2c3d4");
    expect(p.lineAlgo).toBe(1);
    assertRoundTrip(f);
    expect(hrCount(f)).toBe(2);
  });

  it("works without pages; a blank overall comment writes nothing", () => {
    const f = exp(notes({ 0: "Only an overall comment." }));
    expect(f).toBe(
      "# review: report.pdf · J. Doe · sha256:a1b2c3d4 · lineAlgo:1\n\nOnly an overall comment.\n\n---\n## Export history\n- 2026-12-01T14:03+09:00 · J. Doe · sha256:a1b2c3d4\n",
    );
    expect(parseReview(f).overall).toBe("Only an overall comment.");
    expect(exp(notes({ 0: "  \n", 1: "x" }))).toBe(exp(notes({ 1: "x" })));
  });

  it("files without one parse to an empty overall comment and export as before", () => {
    const f = exp(notes({ 1: "one", 3: "three" }));
    expect(f.split("\n").slice(0, 3)).toEqual(["# review: report.pdf · J. Doe · sha256:a1b2c3d4 · lineAlgo:1", "---", "[1p]"]);
    expect(parseReview(f).overall).toBe("");
    assertRoundTrip(f);
  });

  it("tokens come from the header line only; a header without one is all overall comment", () => {
    const p = parseReview("# review: x.pdf · sha256:a1b2c3d4 · lineAlgo:1\n\nsee sha256:ffffffff and lineAlgo:9\n\n---\n[1p]\nnote\n");
    expect(p.sha256).toBe("a1b2c3d4");
    expect(p.lineAlgo).toBe(1);
    expect(p.overall).toBe("see sha256:ffffffff and lineAlgo:9");
    const hand = parseReview("My notes on the draft\nsha256:12345678\n---\n[1p]\nnote\n");
    expect(hand.overall).toBe("My notes on the draft\nsha256:12345678");
    expect(hand.sha256).toBe("12345678");
  });

  it("a hand-written [0p] block joins the overall comment, never the pages", () => {
    const p = parseReview("# review: x.pdf · sha256:a1b2c3d4 · lineAlgo:1\n\nfirst\n\n---\n[0p]\nsecond\n\n---\n[1p]\nnote\n");
    expect(p.overall).toBe("first\n\nsecond");
    expect([...p.pages.keys()]).toEqual([1]);
  });

  it("is escaped like a page note: boundaries and fences inside it stay text", () => {
    const tricky = ["---", "[1p]", "---", "## Export history", "```", "--- inside an unclosed fence"].join("\n");
    const f = exp(notes({ 0: tricky, 3: "three" }));
    const p = parseReview(f);
    expect([...p.pages.keys()]).toEqual([3]);
    expect(p.overall).toBe(normalizeOverallLines(tricky).join("\n"));
    expect(p.history).toHaveLength(1);
    assertRoundTrip(f);
    // A setext underline does not need the blank line a page note gets in front of it.
    expect(normalizeOverallLines("Title\n===")).toEqual(["Title", "==="]);
  });

  it("fuzz: random overall comments with random pages", () => {
    const vocab = ["", "---", "[2p]", "## Export history", "```", "~~~", "line 5", "plain", "===", "- list", "# review: fake · sha256:00000000", "    code"];
    let seed = 777;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const pick = (n: number) => Array.from({ length: n }, () => vocab[Math.floor(rnd() * vocab.length)]).join("\n");
    for (let iter = 0; iter < 800; iter++) {
      const obj: Record<number, string> = { 0: pick(1 + Math.floor(rnd() * 8)) };
      if (rnd() < 0.7) obj[1 + Math.floor(rnd() * 5)] = pick(Math.floor(rnd() * 6));
      const f = exp(notes(obj));
      const expectedPages = Object.entries(obj)
        .filter(([k, v]) => k !== "0" && v.trim() !== "")
        .map(([k]) => Number(k));
      const parsed = parseReview(f);
      expect([...parsed.pages.keys()], f).toEqual(expectedPages);
      expect(parsed.overall, f).toBe(normalizeOverallLines(obj[0]).join("\n"));
      expect(parsed.sha256).toBe("a1b2c3d4");
      expect(parsed.history).toHaveLength(1);
      assertRoundTrip(f);
    }
  });
});
