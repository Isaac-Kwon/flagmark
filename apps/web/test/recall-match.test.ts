import { describe, expect, it } from "vitest";
import { computePageLines, type TextItemLike, type ViewportLike } from "@pdf-reviewer/core";
import { locateQuote, markerPlacement, normalizeForMatch, quoteFoundOnPage } from "../src/recall/match";

const VP: ViewportLike = { transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 };
/** A text item at (x, baseline y in viewport coords) with 10pt glyphs, 5 units per char. */
const item = (str: string, x: number, y: number): TextItemLike => ({
  str,
  transform: [10, 0, 0, 10, x, 800 - y],
  width: str.length * 5,
  height: 10,
});

// Two columns: left column starts at x=50, right column at x=320. Same baselines -> same §4.4 lines.
const ITEMS: TextItemLike[] = [
  item("Left column first line", 50, 100),
  item("Right column first", 320, 100),
  item("Left second line here", 50, 120),
  item("Right second line", 320, 120),
  item("Lonely third line", 50, 140),
];
const PL = computePageLines(ITEMS, VP);

describe("normalizeForMatch", () => {
  it("drops whitespace and keeps an index map", () => {
    const n = normalizeForMatch(" a b\tc ");
    expect(n.text).toBe("abc");
    expect(n.map).toEqual([1, 3, 5]);
  });
  it("NFC-composes decomposed Hangul and accents", () => {
    const decomposed = "각 é"; // 각 é
    const n = normalizeForMatch(decomposed);
    expect(n.text).toBe("각é");
    expect(n.map).toEqual([0, 4]);
  });
});

describe("locateQuote", () => {
  it("two columns: only the right column items are highlighted", () => {
    expect(PL.lines).toHaveLength(3);
    const loc = locateQuote(PL, ITEMS, VP, { start: 1, end: 2 }, "Right column first\nRight second line");
    expect(loc.matched).toBe(true);
    expect(loc.fallback).toBe(false);
    expect(loc.rects).toHaveLength(2);
    for (const r of loc.rects) {
      expect(r.x0).toBeGreaterThanOrEqual(320);
      expect(r.x1).toBeLessThanOrEqual(320 + 18 * 5 + 0.001);
    }
  });

  it("a quote line joined from wrapped PDF lines highlights each line's part", () => {
    // §4.5 joins soft-wrapped lines with a space: one quote line covers two page lines (right column). The items
    // come in content-stream order (left column, then right column), as LaTeX writes them.
    const items = [ITEMS[0], ITEMS[2], ITEMS[4], ITEMS[1], ITEMS[3], item("Right third", 320, 140)];
    const pl = computePageLines(items, VP);
    const loc = locateQuote(pl, items, VP, { start: 1, end: 2 }, "column first Right second");
    expect(loc.matched).toBe(true);
    expect(loc.rects).toHaveLength(2);
    expect(loc.rects[0].x0).toBeCloseTo(320 + 6 * 5);
    expect(loc.rects[0].x1).toBeCloseTo(320 + 18 * 5);
    expect(loc.rects[1].x0).toBeCloseTo(320);
    expect(loc.rects[1].x1).toBeCloseTo(320 + 12 * 5);
    expect(quoteFoundOnPage(pl, "column first Right second\nRight third", items)).toBe(true);
    expect(quoteFoundOnPage(pl, "Right third\ncolumn first Right second", items)).toBe(false);
    expect(quoteFoundOnPage(pl, "column first Right second")).toBe(false); // without items: single lines only
  });

  it("partial item matches are clipped to the matching characters", () => {
    const loc = locateQuote(PL, ITEMS, VP, { start: 1, end: 1 }, "column first line");
    expect(loc.matched).toBe(true);
    const [r] = loc.rects;
    // "Left column first line": "column first line" starts at char 5.
    expect(r.x0).toBeCloseTo(50 + 5 * 5);
    expect(r.x1).toBeCloseTo(50 + 22 * 5);
  });

  it("whitespace and NFC differences do not defeat the match", () => {
    const loc = locateQuote(PL, ITEMS, VP, { start: 3, end: 3 }, "Lonely   third line");
    expect(loc.matched).toBe(true);
  });

  it("falls back to the full line boxes when nothing matches", () => {
    const loc = locateQuote(PL, ITEMS, VP, { start: 1, end: 2 }, "not on this page");
    expect(loc.fallback).toBe(true);
    expect(loc.rects).toHaveLength(2);
    expect(loc.rects[0].x0).toBeCloseTo(50);
    expect(loc.rects[0].x1).toBeCloseTo(320 + 18 * 5);
  });

  it("only searches inside the line range", () => {
    const loc = locateQuote(PL, ITEMS, VP, { start: 1, end: 1 }, "Lonely third line");
    expect(loc.fallback).toBe(true);
  });

  it("lines beyond the page give no rects", () => {
    expect(locateQuote(PL, ITEMS, VP, { start: 10, end: 12 }, "x").rects).toEqual([]);
  });
});

describe("quoteFoundOnPage", () => {
  it("finds quotes anywhere on the page, lines in order", () => {
    expect(quoteFoundOnPage(PL, "Right second line")).toBe(true);
    expect(quoteFoundOnPage(PL, "Left column first line\nLonely third line")).toBe(true);
    expect(quoteFoundOnPage(PL, "Lonely third line\nLeft column first line")).toBe(false);
    expect(quoteFoundOnPage(PL, "Something else")).toBe(false);
  });
});

describe("markerPlacement", () => {
  const text = { x0: 50, x1: 550, top: 0, bottom: 800 };
  it("left half -> left margin, right half -> right margin, outside the text block", () => {
    expect(markerPlacement({ x0: 60, x1: 200, top: 0, bottom: 10 }, text, 600, 5, 6, 28)).toEqual({ side: "left", x: 39 });
    expect(markerPlacement({ x0: 320, x1: 500, top: 0, bottom: 10 }, text, 600, 5, 6, 28)).toEqual({ side: "right", x: 556 });
  });
  it("uses the other margin when one has no room", () => {
    const narrowLeft = { x0: 20, x1: 500, top: 0, bottom: 800 };
    expect(markerPlacement({ x0: 20, x1: 100, top: 0, bottom: 10 }, narrowLeft, 600, 5, 6, 28).side).toBe("right");
  });
});
