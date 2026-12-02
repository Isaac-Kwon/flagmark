import { describe, expect, test } from "vitest";
import { computePageLines, extractQuote, isCjk, pageLineTexts, TEXT_CONTENT_PARAMS } from "../src/lines";
import type { AnyTextItem, TextItemLike, ViewportLike } from "../src/types";

// Synthetic pdf.js-like items. PDF space: origin bottom-left, y up. Page 600 x 800, rotation 0.
const H = 800;
const VP: ViewportLike = { transform: [1, 0, 0, -1, 0, H], width: 600, height: H };

/** Text item at viewport (x, yTop-down baseline) with font size `s`; width defaults to 0.5·s per char. */
function it(str: string, x: number, y: number, s = 10, width?: number): TextItemLike {
  return { str, transform: [s, 0, 0, s, x, H - y], width: width ?? str.length * s * 0.5, height: s, hasEOL: false };
}
/** Whitespace item as pdf.js emits them (height 0, transform still carries the font size). */
function ws(x: number, y: number, s = 10, width = 3, str = " "): TextItemLike {
  return { str, transform: [s, 0, 0, s, x, H - y], width, height: 0, hasEOL: false };
}
const begin: AnyTextItem = { type: "beginMarkedContentProps", id: "mc1" };
const end: AnyTextItem = { type: "endMarkedContent" };

function texts(items: AnyTextItem[], vp: ViewportLike = VP): string[] {
  return pageLineTexts(computePageLines(items, vp));
}

describe("TEXT_CONTENT_PARAMS", () => {
  test("matches the pdf.js viewer text layer", () => {
    expect(TEXT_CONTENT_PARAMS).toEqual({ includeMarkedContent: true, disableNormalization: true });
    expect(Object.isFrozen(TEXT_CONTENT_PARAMS)).toBe(true);
  });
});

describe("isCjk", () => {
  test.each([
    ["한", true],
    ["ᄀ", true], // Hangul Jamo
    ["ㄱ", true], // compatibility Jamo
    ["漢", true],
    ["あ", true],
    ["カ", true],
    ["。", true],
    ["，", true], // fullwidth comma
    ["Ａ", true], // fullwidth A
    ["𠀀", true], // Ext B (astral)
    ["a", false],
    ["1", false],
    [".", false],
    ["é", false],
    ["", false],
  ])("%s -> %s", (ch, want) => expect(isCjk(ch)).toBe(want));
});

describe("computePageLines", () => {
  test("numbers lines top to bottom, items in x order", () => {
    const items = [it("second", 50, 120), it("first", 50, 100), it("B", 120, 100), it("A", 100, 100)];
    const pl = computePageLines(items, VP);
    expect(pageLineTexts(pl)).toEqual(["first A B", "second"]);
    expect(pl.lines.map((l) => l.number)).toEqual([1, 2]);
    expect(pl.lines[0].items).toEqual([1, 3, 2]);
    expect(Array.from(pl.lineOfItem)).toEqual([1, 0, 0, 0]);
    expect(pl.lines[0].itemOffsets).toEqual([0, 6, 8]);
    expect(pl.lines[0].y).toBe(100);
    expect(pl.lines[0].x0).toBe(50);
    expect(pl.lines[0].top).toBe(90);
  });

  test("two-column layout: same baseline merges into one line", () => {
    const items = [
      it("Left column line one", 50, 100),
      it("Left column line two", 50, 112),
      it("Right column line one", 320, 100),
      it("Right column line two", 320, 112),
    ];
    expect(texts(items)).toEqual([
      "Left column line one Right column line one",
      "Left column line two Right column line two",
    ]);
  });

  test("two columns with slightly different baselines still merge within 0.5h", () => {
    const items = [it("left", 50, 100), it("right", 320, 104.9)];
    expect(texts(items)).toEqual(["left right"]);
    expect(texts([it("left", 50, 100), it("right", 320, 105)])).toEqual(["left", "right"]);
  });

  test("superscript joins the line; subscript after a baseline-first line joins too", () => {
    // "E = mc^2" baseline 100, size 10; superscript size 7 raised 3.6
    const sup = [it("E = mc", 50, 100, 10, 30), it("2", 80, 96.4, 7, 3.5), it("holds", 87, 100)];
    expect(texts(sup)).toEqual(["E = mc2 holds"]);
    // x_i: baseline first in sort order (subscript is lower = larger y)
    const sub = [it("x", 50, 100, 10, 5), it("i", 55, 101.5, 7, 2), it("value", 60, 100)];
    expect(texts(sub)).toEqual(["xi value"]);
  });

  test("literal step 5: a line whose reference is a superscript can split off a later subscript", () => {
    // Reference = superscript (y 96.4, h 7); subscript at 101.5 is 5.1 away >= 0.5 * max(7, 7).
    const items = [it("V", 50, 100, 10, 6), it("2", 56, 96.4, 7, 3.5), it("dd", 56, 101.5, 7, 7)];
    expect(texts(items)).toEqual(["V2", "dd"]);
  });

  test("fraction numerator and denominator are separate lines", () => {
    const items = [it("T =", 50, 100, 10, 15), it("1", 70, 93, 7, 3.5), it("fs", 70, 104, 7, 6)];
    // numerator 93 (h 7) -> line 1; baseline 100: 7 >= 0.5 * 10 -> line 2; denominator 104: 4 < 5 -> line 2
    expect(texts(items)).toEqual(["1", "T = fs"]);
  });

  test("rotated text items become their own lines", () => {
    // Text running upward (axis label): transform [0, s, -s, 0, e, f]
    const rot = (str: string, x: number, y: number): TextItemLike => ({
      str,
      transform: [0, 10, -10, 0, x, H - y],
      width: 40,
      height: 10,
    });
    const items = [it("body text", 100, 100), rot("amplitude", 20, 200), rot("(mV)", 20, 150)];
    expect(texts(items)).toEqual(["body text", "(mV)", "amplitude"]);
  });

  test("zero heights fall back to the page median", () => {
    const zero = (str: string, x: number, y: number): TextItemLike => ({
      str,
      transform: [10, 0, 0, 0, x, H - y],
      width: 20,
      height: 0,
    });
    // Median of non-zero heights = 10 -> tolerance 5; zero-height item at +4 joins line 1.
    const items = [it("aa", 50, 100), it("bb", 50, 120), it("cc", 50, 140), zero("zz", 100, 104)];
    expect(texts(items)).toEqual(["aa zz", "bb", "cc"]);
    // All heights zero -> fallback 1: tolerance 0.5
    const allZero = [zero("a", 10, 100), zero("b", 40, 100.4), zero("c", 10, 101)];
    expect(texts(allZero)).toEqual(["a b", "c"]);
  });

  test("whitespace items: not used to build lines, placed by x, suppress inserted spaces", () => {
    const items = [
      it("Hello", 50, 100, 10, 25),
      ws(75, 100, 10, 3),
      it("world", 78, 100, 10, 25),
      ws(300, 300), // stray whitespace far from any line: no line of its own
      it("next", 50, 112, 10, 20),
    ];
    const pl = computePageLines(items, VP);
    // gap 75 -> 78 is 3 > 2.5 but the whitespace item sits in between: no extra space.
    expect(pageLineTexts(pl)).toEqual(["Hello world", "next"]);
    expect(pl.lines[0].items).toEqual([0, 1, 2]);
    expect(pl.lineOfItem[3]).toBe(-1);
    // A whitespace-only page has no lines.
    expect(texts([ws(10, 10), ws(20, 20, 10, 3, " ")])).toEqual([]);
  });

  test("whitespace item above a line's reference joins the next line", () => {
    const items = [it("A", 50, 100, 10, 5), ws(55, 98, 10, 3), it("B", 58, 100, 10, 5)];
    const pl = computePageLines(items, VP);
    expect(pl.lines[0].items).toEqual([0, 1, 2]);
    expect(pageLineTexts(pl)).toEqual(["A B"]);
  });

  test("empty strings and marked content keep their index but are skipped", () => {
    const items: AnyTextItem[] = [begin, it("one", 50, 100), { ...it("", 80, 100), hasEOL: true }, end, it("two", 50, 112)];
    const pl = computePageLines(items, VP);
    expect(pageLineTexts(pl)).toEqual(["one", "two"]);
    expect(Array.from(pl.lineOfItem)).toEqual([-1, 0, -1, -1, 1]);
  });

  test("spacing rule: 0.25h for Latin, 0.5h between CJK, Latin/CJK mixes use 0.25h", () => {
    const pair = (a: string, b: string, gap: number) => {
      const w = a.length * 5;
      return texts([it(a, 50, 100, 10, w), it(b, 50 + w + gap, 100, 10)])[0];
    };
    expect(pair("ab", "cd", 2)).toBe("abcd"); // 0.2h
    expect(pair("ab", "cd", 3)).toBe("ab cd"); // 0.3h
    expect(pair("한글", "문장", 3)).toBe("한글문장"); // CJK both sides, 0.3h
    expect(pair("한글", "문장", 4.9)).toBe("한글문장");
    expect(pair("한글", "문장", 6)).toBe("한글 문장"); // 0.6h
    expect(pair("한글", "PDF", 3)).toBe("한글 PDF"); // mixed: 0.25h rule
    expect(pair("PDF", "리뷰어", 3)).toBe("PDF 리뷰어");
    expect(pair("PDF", "리뷰어", 2)).toBe("PDF리뷰어");
    expect(pair("文字", "。", 4)).toBe("文字。");
    expect(pair("ab", "cd", -5)).toBe("abcd"); // overlap
    // Existing whitespace at the boundary: no extra space.
    expect(pair("ab ", "cd", 6)).toBe("ab cd");
  });

  test("uses h = max of the two neighbours for the gap threshold", () => {
    // gap 3: > 0.25*10 but < 0.25*14 -> no space when the right item is size 14
    const items = [it("ab", 50, 100, 10, 10), it("CD", 63, 100, 14, 14)];
    expect(texts(items)).toEqual(["abCD"]);
  });

  test("page rotation via the viewport transform (rotate 90)", () => {
    // pdf.js PageViewport for rotation 90 of a [0 0 600 800] page: transform [0, 1, 1, 0, 0, 0]
    const vp90: ViewportLike = { transform: [0, 1, 1, 0, 0, 0], width: 800, height: 600 };
    const up = (str: string, e: number, f: number, w: number): TextItemLike => ({
      str,
      transform: [0, 10, -10, 0, e, f],
      width: w,
      height: 10,
    });
    // In viewport coords: x = f, y = e. Lines at viewport y 100 and 112.
    const items = [up("second", 112, 50, 30), up("first", 100, 50, 25), up("line", 100, 80, 20)];
    expect(texts(items, vp90)).toEqual(["first line", "second"]);
  });

  test("Korean/English mix with pdf.js-style whitespace items", () => {
    const items = [
      it("이 문서는", 50, 100, 10, 45),
      ws(95, 100, 10, 3),
      it("PDF", 98, 100, 10, 18),
      ws(116, 100, 10, 3),
      it("리뷰어의", 119, 100, 10, 40),
      it("시험용", 162, 100, 10, 30), // gap 3 = 0.3h between Hangul: no space (needs > 0.5h)
    ];
    expect(texts(items)).toEqual(["이 문서는 PDF 리뷰어의시험용"]);
  });

  test("text is not NFC-normalized in lines (extractQuote does that)", () => {
    const decomposed = "한"; // 한 as Jamo
    expect(texts([it(decomposed, 50, 100)])).toEqual([decomposed]);
  });
});

describe("extractQuote", () => {
  const items: AnyTextItem[] = [
    begin, // 0
    it("The quick brown", 50, 100, 10, 75), // 1
    ws(125, 100, 10, 3), // 2
    it("fox jumps", 128, 100, 10, 45), // 3
    end, // 4
    it("over the lazy", 50, 112, 10, 65), // 5
    it("dog.", 118, 112, 10, 20), // 6  (gap 3 > 2.5: inserted space)
    it("Last line here", 50, 124, 10, 70), // 7
  ];
  const pl = computePageLines(items, VP);

  test("line texts", () => {
    expect(pageLineTexts(pl)).toEqual(["The quick brown fox jumps", "over the lazy dog.", "Last line here"]);
  });

  test("within one item", () => {
    expect(extractQuote(items, pl, { item: 1, offset: 4 }, { item: 1, offset: 9 })).toEqual({
      lines: { start: 1, end: 1 },
      text: "quick",
    });
  });

  test("across lines, first/last cut at offsets, trimmed; wrapped lines joined, a line ending early breaks", () => {
    // Line 2 ends at x 138, well before line 1 (173): "Last" would have fit, so line 3 starts a new paragraph.
    expect(extractQuote(items, pl, { item: 1, offset: 10 }, { item: 7, offset: 4 })).toEqual({
      lines: { start: 1, end: 3 },
      text: "brown fox jumps over the lazy dog.\nLast",
    });
  });

  test("reversed order gives the same result", () => {
    const a = extractQuote(items, pl, { item: 1, offset: 10 }, { item: 6, offset: 3 });
    const b = extractQuote(items, pl, { item: 6, offset: 3 }, { item: 1, offset: 10 });
    expect(a).toEqual({ lines: { start: 1, end: 2 }, text: "brown fox jumps over the lazy dog" });
    expect(b).toEqual(a);
    expect(extractQuote(items, pl, { item: 1, offset: 9 }, { item: 1, offset: 4 }).text).toBe("quick");
  });

  test("inserted spaces between items are kept", () => {
    expect(extractQuote(items, pl, { item: 5, offset: 9 }, { item: 6, offset: 4 }).text).toBe("lazy dog.");
  });

  test("whitespace items as endpoints", () => {
    expect(extractQuote(items, pl, { item: 2, offset: 0 }, { item: 3, offset: 3 }).text).toBe("fox");
    expect(extractQuote(items, pl, { item: 1, offset: 10 }, { item: 2, offset: 1 }).text).toBe("brown");
  });

  test("positions on marked-content items snap to the nearest text item", () => {
    // start on begin (0) -> item 1 offset 0; end on end-marker (4) -> item 3 end
    expect(extractQuote(items, pl, { item: 0, offset: 0 }, { item: 4, offset: 0 })).toEqual({
      lines: { start: 1, end: 1 },
      text: "The quick brown fox jumps",
    });
    // start on end-marker (4) -> forward to item 5
    expect(extractQuote(items, pl, { item: 4, offset: 0 }, { item: 5, offset: 4 }).text).toBe("over");
  });

  test("selection ending at offset 0 of the next line does not add that line", () => {
    expect(extractQuote(items, pl, { item: 5, offset: 0 }, { item: 7, offset: 0 })).toEqual({
      lines: { start: 2, end: 2 },
      text: "over the lazy dog.",
    });
  });

  test("empty / collapsed selection", () => {
    expect(extractQuote(items, pl, { item: 1, offset: 3 }, { item: 1, offset: 3 })).toEqual({
      lines: { start: 0, end: 0 },
      text: "",
    });
    expect(extractQuote([begin, end], computePageLines([begin, end], VP), { item: 0, offset: 0 }, { item: 1, offset: 0 }).text).toBe("");
  });

  test("offsets are clamped to the item", () => {
    expect(extractQuote(items, pl, { item: 7, offset: -3 }, { item: 7, offset: 99 }).text).toBe("Last line here");
  });

  test("two-column selection keeps only the selected column", () => {
    // Stream order: left column first, then right column (as LaTeX emits it).
    const cols: AnyTextItem[] = [
      it("left one", 50, 100, 10, 40), // 0
      it("left two", 50, 112, 10, 40), // 1
      it("left three", 50, 124, 10, 50), // 2
      it("right one", 320, 100, 10, 45), // 3
      it("right two", 320, 112, 10, 45), // 4
    ];
    const cpl = computePageLines(cols, VP);
    expect(pageLineTexts(cpl)).toEqual(["left one right one", "left two right two", "left three"]);
    expect(extractQuote(cols, cpl, { item: 0, offset: 5 }, { item: 1, offset: 8 })).toEqual({
      lines: { start: 1, end: 2 },
      text: "one left two",
    });
    expect(extractQuote(cols, cpl, { item: 3, offset: 0 }, { item: 4, offset: 5 })).toEqual({
      lines: { start: 1, end: 2 },
      text: "right one right",
    });
  });

  test("NFC normalization and trimming", () => {
    const k: AnyTextItem[] = [it("  한글  ", 50, 100, 10, 40)];
    const kpl = computePageLines(k, VP);
    expect(extractQuote(k, kpl, { item: 0, offset: 0 }, { item: 0, offset: 99 }).text).toBe("한글");
  });

  test("superscript inside a quoted line", () => {
    const sup = [it("E = mc", 50, 100, 10, 30), it("2", 80, 96.4, 7, 3.5), it("holds", 87, 100)];
    const spl = computePageLines(sup, VP);
    expect(extractQuote(sup, spl, { item: 0, offset: 0 }, { item: 2, offset: 5 }).text).toBe("E = mc2 holds");
  });
});

describe("extractQuote: soft wraps vs. real breaks", () => {
  // A justified column from x 50 to 300 (font size 10, baselines 12 apart), one item per line.
  const full = (str: string, y: number, x = 50) => it(str, x, y, 10, 300 - x);
  const quote = (items: AnyTextItem[], end = items.length - 1, endOffset?: number) => {
    const last = items[end] as TextItemLike;
    return extractQuote(items, computePageLines(items, VP), { item: 0, offset: 0 }, { item: end, offset: endOffset ?? last.str.length })
      .text;
  };

  test("wrapped lines of one paragraph are joined with a space", () => {
    expect(quote([full("The first line of", 100), full("the paragraph goes", 112), it("on here.", 50, 124, 10, 40)])).toBe(
      "The first line of the paragraph goes on here.",
    );
  });

  test("a short last line followed by an indented line starts a new paragraph", () => {
    const items = [full("end of one", 100), it("paragraph.", 50, 112, 10, 50), full("Next paragraph", 124, 65), full("continues", 136)];
    expect(quote(items)).toBe("end of one paragraph.\nNext paragraph continues");
  });

  test("an indented line breaks even when the previous line is full", () => {
    expect(quote([full("full line", 100), full("full line again.", 112), full("Indented start", 124, 65)])).toBe(
      "full line full line again.\nIndented start",
    );
  });

  test("a selection ending inside the next paragraph's first line still sees where that line ends", () => {
    // Only "Next" of line 2 is selected; the rest of the line tells that line 1 ended early.
    const items = [it("last line.", 50, 100, 10, 50), full("Next paragraph here", 112)];
    expect(quote(items, 1, 4)).toBe("last line.\nNext");
  });

  test("extra vertical space separates paragraphs", () => {
    const items = [full("one", 100), full("two", 112), full("three", 124), full("four", 142), full("five", 154)];
    expect(quote(items)).toBe("one two three\nfour five");
  });

  test("bullet items stay on their own lines; a hanging continuation is joined", () => {
    const items = [full("• first item that", 100), full("wraps", 112, 60), full("• second item", 124)];
    expect(quote(items)).toBe("• first item that wraps\n• second item");
    const refs = [full("[1] A. Author, a long", 100), full("title of the paper.", 112, 65), full("[2] B. Author", 124)];
    expect(quote(refs)).toBe("[1] A. Author, a long title of the paper.\n[2] B. Author");
  });

  test("a hyphenated line end is joined with a space (hyphen kept for the merge)", () => {
    expect(quote([full("an approx-", 100), full("imation of the", 112)])).toBe("an approx- imation of the");
  });

  test("printed line numbers beside the text do not count as indentation", () => {
    const items = [it("4", 20, 100, 10, 5), full("first wrapped", 100), full("second line", 112), it("5", 20, 124, 10, 5), full("third", 124)];
    expect(quote(items)).toBe("4 first wrapped second line 5 third");
  });

  test("hand-built line models without item geometry keep every break", () => {
    const items = [full("a", 100), full("b", 112)];
    const pl = computePageLines(items, VP);
    for (const l of pl.lines) delete l.itemX0;
    expect(extractQuote(items, pl, { item: 0, offset: 0 }, { item: 1, offset: 1 }).text).toBe("a\nb");
  });
});
