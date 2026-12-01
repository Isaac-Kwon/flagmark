import { describe, expect, it } from "vitest";
import {
  commentId,
  fenceFor,
  fenceMask,
  formatQuoteBlock,
  hasUnclosedFence,
  parseNote,
  parseQuoteHead,
  planQuoteInsertion,
  reviewFileName,
  scanFences,
  slugify,
} from "../src/blocks";

const L = (s: string) => s.split("\n");

describe("scanFences (CommonMark)", () => {
  it("finds backtick and tilde fences with info strings", () => {
    const f = scanFences(L("a\n```js\nx\n```\n~~~\ny\n~~~"));
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ openLine: 1, closeLine: 3, char: "`", length: 3, info: "js", content: "x" });
    expect(f[1]).toMatchObject({ openLine: 4, closeLine: 6, char: "~", length: 3, info: "", content: "y" });
  });

  it("closing fence must use the same char and be at least as long", () => {
    const f = scanFences(L("````\n```\n~~~~\n`````"));
    expect(f).toHaveLength(1);
    expect(f[0].closeLine).toBe(3);
    expect(f[0].content).toBe("```\n~~~~");
  });

  it("closing fence may not have an info string but may have trailing spaces and ≤3 indent", () => {
    expect(scanFences(L("```\nx\n``` js\n```"))[0].closeLine).toBe(3);
    expect(scanFences(L("```\nx\n   ```  "))[0].closeLine).toBe(2);
    expect(scanFences(L("```\nx\n    ```"))[0].closeLine).toBeNull();
  });

  it("rejects backticks in a backtick fence info string, indent ≥4, and <3 chars", () => {
    expect(scanFences(L("``` a`b\nx"))).toHaveLength(0);
    expect(scanFences(L("~~~ a`b\nx\n~~~"))).toHaveLength(1);
    expect(scanFences(L("    ```\nx"))).toHaveLength(0);
    expect(scanFences(L("``\nx"))).toHaveLength(0);
    expect(scanFences(L("\t```\nx"))).toHaveLength(0);
  });

  it("reports unclosed fences and strips opening indent from content", () => {
    const f = scanFences(L("  ```\n    a\n b\nc"));
    expect(f[0].closeLine).toBeNull();
    expect(f[0].content).toBe("  a\nb\nc");
    expect(hasUnclosedFence("x\n```\ny")).toBe(true);
    expect(hasUnclosedFence("x\n```\ny\n```")).toBe(false);
    expect(hasUnclosedFence("~~~\n```\n")).toBe(true);
  });

  it("fenceMask marks open, content and close lines", () => {
    expect(fenceMask(L("a\n```\nb\n```\nc"))).toEqual([false, true, true, true, false]);
    expect(fenceMask(L("a\n~~~\nb"))).toEqual([false, true, true]);
  });
});

describe("parseQuoteHead", () => {
  it("parses line, ranges, area, src and unknown fields", () => {
    expect(parseQuoteHead("line 12")).toMatchObject({ line: { start: 12, end: 12 }, fields: ["line 12"] });
    expect(parseQuoteHead("line 30-32")?.line).toEqual({ start: 30, end: 32 });
    const h = parseQuoteHead("line 12-18 · area 10,40,90,60 · src C:dir/ch07.tex:140-147 · foo bar")!;
    expect(h.line).toEqual({ start: 12, end: 18 });
    expect(h.area).toEqual([10, 40, 90, 60]);
    expect(h.src).toEqual({ path: "C:dir/ch07.tex", start: 140, end: 147 });
    expect(h.fields).toHaveLength(4);
    expect(parseQuoteHead("area 0,0,100,100")?.area).toEqual([0, 0, 100, 100]);
    expect(parseQuoteHead("line 3 · src a.tex:9")?.src).toEqual({ path: "a.tex", start: 9, end: 9 });
  });

  it("rejects non-heads", () => {
    for (const s of ["line", "line x", "src a.tex:3", "Line 3", "line 3 ·", "line 3 · Foo bar", "text line 3", ""]) {
      expect(parseQuoteHead(s)).toBeNull();
    }
  });

  it("tolerates trailing whitespace", () => {
    expect(parseQuoteHead("line 4  ")?.line).toEqual({ start: 4, end: 4 });
  });
});

describe("parseNote", () => {
  const note = [
    "page comment",
    "",
    "line 12",
    "```",
    "quoted",
    "```",
    "comment one",
    "",
    "more",
    "line 30-32",
    "````",
    "a ``` b",
    "````",
    "```latex",
    "\\alpha",
    "```",
    "comment two",
    "",
    "line 5",
    "not a quote (no fence)",
  ].join("\n");

  it("splits page comment, quote blocks and comments", () => {
    const s = parseNote(note);
    expect(s.pageComment).toBe("page comment");
    expect(s.quotes).toHaveLength(2);
    expect(s.quotes[0]).toMatchObject({ headLine: 2, endLine: 5 });
    expect(s.quotes[0].fence.content).toBe("quoted");
    expect(s.comments[0].body).toBe("comment one\n\nmore");
    expect(s.comments[0]).toMatchObject({ startLine: 2, endLine: 8 });
    expect(s.quotes[1].fence.content).toBe("a ``` b");
    expect(s.quotes[1].latex?.content).toBe("\\alpha");
    expect(s.quotes[1].endLine).toBe(15);
    expect(s.comments[1].body).toBe("comment two\n\nline 5\nnot a quote (no fence)");
    expect(s.hasUnclosedFence).toBe(false);
  });

  it("a head line needs the fence on the very next line", () => {
    const s = parseNote("line 3\n\n```\nx\n```");
    expect(s.quotes).toHaveLength(0);
    expect(s.fences).toHaveLength(1);
  });

  it("a fence directly after another fence is not a head", () => {
    const s = parseNote("line 3\n```\nx\n```\n```\ny\n```");
    expect(s.quotes).toHaveLength(1);
    expect(s.quotes[0].latex).toBeUndefined();
  });

  it("detects unclosed fences", () => {
    const s = parseNote("line 3\n```\nx");
    expect(s.hasUnclosedFence).toBe(true);
    expect(s.quotes[0].endLine).toBe(2);
  });
});

describe("formatQuoteBlock", () => {
  it("formats the §4.5 insertion content", () => {
    expect(formatQuoteBlock({ lines: { start: 12, end: 12 }, text: "어쩌구저쩌구" })).toBe("line 12\n```\n어쩌구저쩌구\n```\n\n");
    expect(formatQuoteBlock({ lines: { start: 30, end: 32 }, text: "a\nb" })).toBe("line 30-32\n```\na\nb\n```\n\n");
  });

  it("joins fields with ' · ' and supports area-only and src", () => {
    expect(formatQuoteBlock({ lines: { start: 12, end: 18 }, area: [10, 40, 90, 60], text: "t" })).toBe(
      "line 12-18 · area 10,40,90,60\n```\nt\n```\n\n",
    );
    expect(formatQuoteBlock({ area: [10, 40, 90, 60], text: "" })).toBe("area 10,40,90,60\n```\n```\n\n");
    expect(
      formatQuoteBlock({ lines: { start: 1, end: 2 }, src: { path: "ch07.tex", start: 140, end: 147 }, text: "x" }),
    ).toBe("line 1-2 · src ch07.tex:140-147\n```\nx\n```\n\n");
    expect(() => formatQuoteBlock({ text: "x" })).toThrow();
  });

  it("fence length = longest backtick run + 1, min 3", () => {
    expect(fenceFor("no ticks")).toBe("```");
    expect(fenceFor("a `b` c")).toBe("```");
    expect(fenceFor("``")).toBe("```");
    expect(fenceFor("```")).toBe("````");
    expect(fenceFor("x\n`````\ny")).toBe("``````");
    const b = formatQuoteBlock({ lines: { start: 1, end: 1 }, text: "```\ncode\n```" });
    expect(b).toBe("line 1\n````\n```\ncode\n```\n````\n\n");
    const s = parseNote(b);
    expect(s.quotes[0].fence.content).toBe("```\ncode\n```");
  });

  it("adds an optional latex fence and the result parses back as one quote block", () => {
    const b = formatQuoteBlock({ lines: { start: 3, end: 4 }, text: "E = mc^2", latex: "$E=mc^2$" });
    expect(b).toBe("line 3-4\n```\nE = mc^2\n```\n```latex\n$E=mc^2$\n```\n\n");
    const s = parseNote(b);
    expect(s.quotes[0].latex?.content).toBe("$E=mc^2$");
  });
});

describe("planQuoteInsertion", () => {
  const block = formatQuoteBlock({ lines: { start: 7, end: 7 }, text: "Q" });
  const apply = (note: string, cursor: number | null) => {
    const p = planQuoteInsertion(note, cursor, block);
    const out = note.slice(0, p.offset) + p.insert + note.slice(p.offset);
    return { out, p };
  };

  it("empty note: block only, cursor on the blank line after it", () => {
    const { out, p } = apply("", null);
    expect(out).toBe(block);
    expect(p.cursorAfter).toBe(block.length - 1);
    expect(out.slice(0, p.cursorAfter)).toBe("line 7\n```\nQ\n```\n");
  });

  it("no cursor: end of note with exactly one blank line before", () => {
    expect(apply("abc", null).out).toBe("abc\n\n" + block);
    expect(apply("abc\n", null).out).toBe("abc\n\n" + block);
    expect(apply("abc\n\n", null).out).toBe("abc\n\n" + block);
    expect(apply("abc\n  ", null).out).toBe("abc\n  \n" + block);
  });

  it("cursor in a paragraph: after that paragraph", () => {
    const note = "p1 a\np1 b\n\np2";
    const { out, p } = apply(note, 2);
    expect(out).toBe("p1 a\np1 b\n\n" + block + "\np2");
    expect(out.slice(p.cursorAfter)).toBe("\n\np2");
    expect(out.slice(0, p.cursorAfter).endsWith("```\n")).toBe(true);
  });

  it("cursor in the last paragraph without trailing newline", () => {
    expect(apply("p1\n\np2", 6).out).toBe("p1\n\np2\n\n" + block);
  });

  it("cursor inside a quote fence: after the whole quote block (incl. latex)", () => {
    const note = "line 1\n```\nA\n```\n```latex\nX\n```\ncomment";
    const { out } = apply(note, note.indexOf("A"));
    expect(out).toBe("line 1\n```\nA\n```\n```latex\nX\n```\n\n" + block + "comment");
  });

  it("cursor inside a plain fence: after that fence", () => {
    const note = "```\ncode\n```\n\nafter";
    expect(apply(note, 5).out).toBe("```\ncode\n```\n\n" + block + "\nafter");
  });

  it("cursor on a quote head line", () => {
    const note = "line 1\n```\nA\n```";
    expect(apply(note, 2).out).toBe(note + "\n\n" + block);
  });

  it("cursor on a blank line: right after it, no extra blank line", () => {
    const note = "p1\n\n\np2";
    expect(apply(note, 3).out).toBe("p1\n\n" + block + "\np2");
  });

  it("paragraph directly followed by a quote head: insert before the head", () => {
    const note = "text\nline 2\n```\nB\n```";
    expect(apply(note, 1).out).toBe("text\n\n" + block + "line 2\n```\nB\n```");
  });

  it("repeated quoting right after a quote stacks in order", () => {
    let note = "";
    let cur: number | null = null;
    for (const n of [1, 2, 3]) {
      const b = formatQuoteBlock({ lines: { start: n, end: n }, text: `q${n}` });
      const p = planQuoteInsertion(note, cur, b);
      note = note.slice(0, p.offset) + p.insert + note.slice(p.offset);
      cur = p.cursorAfter;
    }
    const s = parseNote(note);
    expect(s.quotes.map((q) => q.fence.content)).toEqual(["q1", "q2", "q3"]);
  });
});

describe("slugify / reviewFileName / commentId", () => {
  it("slugify", () => {
    expect(slugify("J. Doe")).toBe("J-Doe");
    expect(slugify("M. Kwon")).toBe("M-Kwon");
    expect(slugify("권민")).toBe("권민");
    expect(slugify("  권 민 . ")).toBe("권-민");
    expect(slugify("a_b/c!d")).toBe("abcd");
    expect(slugify("x--y")).toBe("x-y");
    expect(slugify("Ünïcødé 2")).toBe("Ünïcødé-2");
    expect(slugify("...")).toBe("");
  });

  it("reviewFileName", () => {
    expect(reviewFileName("report.pdf", "J. Doe")).toBe("report.review.J-Doe.md");
    expect(reviewFileName("report.PDF", null)).toBe("report.review.md");
    expect(reviewFileName("report.pdf", "")).toBe("report.review.md");
    expect(reviewFileName("my.paper.v2.pdf", "권민")).toBe("my.paper.v2.review.권민.md");
    expect(reviewFileName("noext", "a")).toBe("noext.review.a.md");
  });

  it("commentId", () => {
    expect(
      commentId({ firstHistoryName: "J. Doe", page: 3, kind: "line", lineStart: 12, quoteSha6: "ABCDEF12" }),
    ).toBe("J-Doe-p3-l12-abcdef");
    expect(commentId({ firstHistoryName: null, page: 1, kind: "page" })).toBe("anon-p1-page");
    expect(
      commentId({ firstHistoryName: "...", page: 2, kind: "area", area: [10, 40, 90, 60], quoteSha6: "012345" }),
    ).toBe("anon-p2-a10-40-012345");
    expect(() => commentId({ firstHistoryName: "x", page: 1, kind: "line", lineStart: 1 })).toThrow();
  });
});
