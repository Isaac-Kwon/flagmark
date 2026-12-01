import path from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { detectPrintedLines, emailCaseCounts, flattenQuote, formatEmailReview, printedRangeForQuote, shortenQuote, stripPrintedNumbers } from "../src/email";
import { computePageLines } from "../src/lines";
import type { PageLines, TextItemLike, ViewportLike } from "../src/types";
import { REPO_ROOT, loadPdfPages, type LoadedPage } from "./helpers/pdf";

describe("flattenQuote", () => {
  test("joins lines with spaces and rejoins hyphenated words", () => {
    expect(flattenQuote("the con-\ntrol loop\nis stable")).toBe("the control loop is stable");
  });
  test("keeps hyphens before capitals / digits", () => {
    expect(flattenQuote("state-of-the-\nArt")).toBe("state-of-the- Art");
  });
  test("Korean lines join with a space, Chinese / Japanese without", () => {
    expect(flattenQuote("한국어와 영어가\n섞인 문장")).toBe("한국어와 영어가 섞인 문장");
    expect(flattenQuote("日本語の\n文章")).toBe("日本語の文章");
  });
});

describe("shortenQuote", () => {
  test("leaves short quotes alone", () => {
    expect(shortenQuote("short quote", 160)).toBe("short quote");
    expect(shortenQuote("x".repeat(500), 0)).toBe("x".repeat(500));
  });
  test("cuts long quotes at word boundaries", () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ");
    const s = shortenQuote(words, 60);
    expect(s.startsWith("w0 w1 ")).toBe(true);
    expect(s.endsWith(" w59")).toBe(true);
    expect(s).toContain(" … ");
    expect(Array.from(s).length).toBeLessThanOrEqual(64);
    const original = new Set(words.split(" "));
    for (const w of s.split(" ")) if (w !== "…") expect(original.has(w), w).toBe(true); // no cut words
  });
});

describe("formatEmailReview", () => {
  const notes = new Map<number, string>([
    [3, "Figures are too small on this page.\nPlease enlarge.\n\nline 12\n```\nthe con-\ntrol loop\n```\nToo long. Shorten.\n\nline 20-21 · area 10,40,90,60\n```\nmultiple\nlines\n```\n"],
    [1, "line 5\n```\nalpha\n```\nTypo.\n"],
    [2, "   \n"],
    [4, "area 70,5,95,20\n```\n```\nWhat is this mark?\n"],
  ]);

  test("quote-only locations without printed line numbers", () => {
    expect(formatEmailReview(notes)).toBe(
      [
        '1. p. 1: "alpha"',
        "   Typo.",
        "",
        "2. p. 3: Figures are too small on this page.",
        "         Please enlarge.",
        "",
        '3. p. 3: "the control loop"',
        "   Too long. Shorten.",
        "",
        '4. p. 3: "multiple lines"',
        "",
        "5. p. 4, marked area (top right)",
        "   What is this mark?",
        "",
      ].join("\n"),
    );
  });

  test("printed line numbers when the locator finds them", () => {
    const out = formatEmailReview(notes, {
      printedLines: (page, head) => (page === 3 && head.line ? { start: head.line.start + 100, end: head.line.end + 100 } : null),
    });
    expect(out).toContain('3. p. 3, l. 112: "the control loop"');
    expect(out).toContain('4. p. 3, ll. 120–121: "multiple lines"');
    expect(out).toContain('1. p. 1: "alpha"');
  });

  test("margin numbers picked up by a selection across lines are dropped, even when not shown", () => {
    const n = new Map([[1, "line 9-10\n```\nfixed at exactly one point two\n10 volts for every\n```\nTolerance?\n"]]);
    const printedLines = () => ({ start: 9, end: 10 });
    expect(formatEmailReview(n, { printedLines })).toBe('1. p. 1, ll. 9–10: "fixed at exactly one point two volts for every"\n   Tolerance?\n');
    expect(formatEmailReview(n, { printedLines, showPrintedLines: false })).toBe(
      '1. p. 1: "fixed at exactly one point two volts for every"\n   Tolerance?\n',
    );
    // Numbers outside the printed range are text.
    expect(stripPrintedNumbers("a\n42 samples", { start: 9, end: 10 })).toBe("a\n42 samples");
  });

  test("multi-line comments hang under the field; empty review gives empty text", () => {
    const many = new Map<number, string>(Array.from({ length: 10 }, (_, i) => [i + 1, `page ${i + 1}\nmore`] as [number, string]));
    const out = formatEmailReview(many);
    expect(out).toContain("10. p. 10: page 10\n           more\n");
    expect(formatEmailReview(new Map())).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Detection on synthetic pages

const H = 800;
const VP: ViewportLike = { transform: [1, 0, 0, -1, 0, H], width: 600, height: H };
function it(str: string, x: number, y: number, s = 10): TextItemLike {
  return { str, transform: [s, 0, 0, s, x, H - y], width: str.length * s * 0.5, height: s, hasEOL: false };
}

describe("detectPrintedLines (synthetic)", () => {
  test("a numeric table column inside the text is not line numbering", () => {
    const items: TextItemLike[] = [];
    for (let k = 0; k < 8; k++) {
      items.push(it("Year", 100, 100 + k * 40), it(String(2019 + k), 200, 100 + k * 40));
    }
    items.push(it("Total", 200, 90)); // header text in the same strip
    items.push(it("Total", 200, 300));
    const pl = computePageLines(items, VP);
    expect(detectPrintedLines(items, VP)).toBeNull();
  });

  test("too few numbers, or decreasing numbers, are rejected", () => {
    const few = [it("1", 40, 100), it("2", 40, 300), it("3", 40, 500), it("text", 80, 100)];
    expect(detectPrintedLines(few, VP)).toBeNull();
    const dec = [5, 4, 3, 2, 1].map((v, k) => it(String(v), 40, 100 + k * 100));
    expect(detectPrintedLines(dec, VP)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Real lineno output (fixtures/en-lineno.pdf)

let pages: LoadedPage[];
let lines: PageLines[];
beforeAll(async () => {
  pages = await loadPdfPages(path.join(REPO_ROOT, "fixtures", "en-lineno.pdf"));
  lines = pages.map((p) => computePageLines(p.items, p.viewport));
});

/** §4.4 line range of `phrase` (may span a line break given as "\n") on 1-based page `n`. */
function locate(n: number, phrase: string): { start: number; end: number } {
  const parts = phrase.split("\n");
  const ls = lines[n - 1].lines;
  const a = ls.findIndex((l) => l.text.includes(parts[0]));
  expect(a, `"${parts[0]}" on page ${n}`).toBeGreaterThanOrEqual(0);
  const b = parts.length > 1 ? ls.findIndex((l, i) => i > a && l.text.includes(parts[parts.length - 1])) : a;
  expect(b).toBeGreaterThanOrEqual(a);
  return { start: a + 1, end: b + 1 };
}

function printed(n: number, phrase: string) {
  const p = pages[n - 1];
  const det = detectPrintedLines(p.items, p.viewport);
  expect(det, `lineno detected on page ${n}`).not.toBeNull();
  return printedRangeForQuote(p.items, p.viewport, lines[n - 1], det!, locate(n, phrase), phrase);
}

describe("detectPrintedLines (fixtures/en-lineno.pdf)", () => {
  test("strips per page: one column, modulo, two columns (gutter), two columns (outer margins)", () => {
    const counts = pages.map((p, i) => detectPrintedLines(p.items, p.viewport)?.columns.length ?? 0);
    expect(counts).toEqual([1, 1, 2, 2]);
  });

  test("one column, every line numbered", () => {
    expect(printed(1, "Alpha target sentence")).toEqual({ start: 2, end: 2 });
    expect(printed(1, "fixed at exactly one point two\nvolts for every measurement")).toEqual({ start: 9, end: 10 });
  });

  test("modulo numbering: labelled and interpolated lines", () => {
    expect(printed(2, "Gamma target sentence")).toEqual({ start: 25, end: 25 });
    expect(printed(2, "number 22 keeps the paragraph")).toEqual({ start: 28, end: 28 });
  });

  test("two columns pick the strip of the quote's column", () => {
    expect(printed(3, "Delta target sentence sits in the")).toEqual({ start: 70, end: 70 });
    expect(printed(3, "Epsilon target sentence sits")).toEqual({ start: 123, end: 123 });
    expect(printed(4, "Zeta target sentence sits in the")).toEqual({ start: 152, end: 152 });
    expect(printed(4, "Eta target sentence sits in the right column.")).toEqual({ start: 206, end: 206 });
  });

  test("PDFs without lineno have no strips", { timeout: 30000 }, async () => {
    for (const f of ["en-twocol.pdf", "ko-xelatex.pdf", "ko-xelatex-rev.pdf", "slides-169.pdf", "link.pdf", "long-60p.pdf"]) {
      const ps = await loadPdfPages(path.join(REPO_ROOT, "fixtures", f));
      for (const p of ps) {
        expect(detectPrintedLines(p.items, p.viewport), `${f} p${p.pageNumber}`).toBeNull();
      }
    }
  });
});

describe("EmailOptions.lineNumbers", () => {
  const notes = new Map<number, string>([
    [2, "Page.\n\nline 4\n```\nalpha\n```\nA.\n\nline 4-5\n```\nbeta\n```\nB.\n\narea 10,10,20,20\n```\ngamma\n```\nG.\n\narea 70,5,95,20\n```\n```\nArea.\n"],
  ]);
  // Printed range for alpha only; beta has none; gamma (no `line`) is never asked.
  const printedLines = (_page: number, _head: unknown, text: string) => (text.includes("alpha") ? { start: 40, end: 40 } : null);

  test("printed (default) uses the callback's range; quotes without one fall to quoteNoLines", () => {
    expect(emailCaseCounts(notes, { printedLines })).toEqual({ quoteLines: 1, quoteNoLines: 2, areaItem: 1, pageItem: 1 });
    expect(emailCaseCounts(notes, { printedLines, lineNumbers: "printed" })).toEqual({ quoteLines: 1, quoteNoLines: 2, areaItem: 1, pageItem: 1 });
    expect(formatEmailReview(notes, { printedLines })).toBe(
      [
        "1. p. 2: Page.",
        "",
        '2. p. 2, l. 40: "alpha"',
        "   A.",
        "",
        '3. p. 2: "beta"',
        "   B.",
        "",
        '4. p. 2: "gamma"',
        "   G.",
        "",
        "5. p. 2, marked area (top right)",
        "   Area.",
        "",
      ].join("\n"),
    );
  });

  test("app uses the quote head's own line / range, whatever the callback says", () => {
    expect(emailCaseCounts(notes, { printedLines, lineNumbers: "app" })).toEqual({ quoteLines: 2, quoteNoLines: 1, areaItem: 1, pageItem: 1 });
    expect(formatEmailReview(notes, { lineNumbers: "app" })).toBe(
      [
        "1. p. 2: Page.",
        "",
        '2. p. 2, l. 4: "alpha"',
        "   A.",
        "",
        '3. p. 2, ll. 4–5: "beta"',
        "   B.",
        "",
        '4. p. 2: "gamma"',
        "   G.",
        "",
        "5. p. 2, marked area (top right)",
        "   Area.",
        "",
      ].join("\n"),
    );
  });

  test("auto uses the printed range where found and the quote head's own line elsewhere", () => {
    expect(emailCaseCounts(notes, { printedLines, lineNumbers: "auto" })).toEqual({ quoteLines: 2, quoteNoLines: 1, areaItem: 1, pageItem: 1 });
    const text = formatEmailReview(notes, { printedLines, lineNumbers: "auto" });
    expect(text).toContain('2. p. 2, l. 40: "alpha"');
    expect(text).toContain('3. p. 2, ll. 4–5: "beta"');
    expect(text).toContain('4. p. 2: "gamma"');
    // Without a printed lookup (no PDF / no lineno) it is the same as app.
    expect(formatEmailReview(notes, { lineNumbers: "auto" })).toBe(formatEmailReview(notes, { lineNumbers: "app" }));
  });

  test("none shows no line numbers; area-only and page comments never have any", () => {
    expect(emailCaseCounts(notes, { printedLines, lineNumbers: "none" })).toEqual({ quoteLines: 0, quoteNoLines: 3, areaItem: 1, pageItem: 1 });
    const text = formatEmailReview(notes, { printedLines, lineNumbers: "none" });
    expect(text).not.toMatch(/l\. \d|ll\. \d/);
    expect(text).toContain('2. p. 2: "alpha"');
  });

  test("lineNumbers wins over showPrintedLines; showPrintedLines false alone means none", () => {
    expect(emailCaseCounts(notes, { printedLines, showPrintedLines: false })).toEqual({ quoteLines: 0, quoteNoLines: 3, areaItem: 1, pageItem: 1 });
    expect(emailCaseCounts(notes, { printedLines, showPrintedLines: false, lineNumbers: "app" }).quoteLines).toBe(2);
    expect(emailCaseCounts(notes, { printedLines, showPrintedLines: true, lineNumbers: "none" }).quoteLines).toBe(0);
    expect(formatEmailReview(notes, { printedLines, showPrintedLines: false, lineNumbers: "printed" })).toContain('l. 40: "alpha"');
  });

  test("printed margin numbers are stripped from the quote whatever is shown", () => {
    const n = new Map<number, string>([[1, "line 4\n```\n10 first\n11 second\n```\nC.\n"]]);
    const cb = () => ({ start: 10, end: 11 });
    for (const lineNumbers of ["printed", "app", "none"] as const) {
      expect(formatEmailReview(n, { printedLines: cb, lineNumbers }), lineNumbers).toContain('"first second"');
    }
    expect(formatEmailReview(n, { printedLines: cb, lineNumbers: "app" })).toContain("l. 4:");
    expect(formatEmailReview(n, { printedLines: cb, lineNumbers: "printed" })).toContain("ll. 10–11:");
  });
});
