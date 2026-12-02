import { describe, expect, test } from "vitest";
import { computeItemBoxes, computePageLines, extractItemsText, extractQuote, itemsInBox } from "../src/lines";
import type { TextItemLike, ViewportLike } from "../src/types";

const H = 800;
const VP: ViewportLike = { transform: [1, 0, 0, -1, 0, H], width: 600, height: H };
function it(str: string, x: number, y: number, s = 10): TextItemLike {
  return { str, transform: [s, 0, 0, s, x, H - y], width: str.length * s * 0.5, height: s };
}

// Two lines: "Hello world" (y=100), "second line" (y=120); words separated by a gap > 0.25h.
const items = [it("Hello", 50, 100), it("world", 90, 100), it("second", 50, 120), it("line", 100, 120)];
const pl = computePageLines(items, VP);
const boxes = computeItemBoxes(items, VP);

describe("itemsInBox", () => {
  test("selects items covered at least 50%", () => {
    // Box covering the first line only (items occupy y 90..100 in viewport coords).
    const s = itemsInBox(boxes, { x0: 0, y0: 85, x1: 600, y1: 105 });
    expect([...s].sort()).toEqual([0, 1]);
  });
  test("partial overlap below 50% excluded, at/above included", () => {
    // "Hello" spans x 50..75; cut at x=62.5 is exactly 50%.
    expect(itemsInBox(boxes, { x0: 62.5, y0: 85, x1: 80, y1: 105 }).has(0)).toBe(true);
    expect(itemsInBox(boxes, { x0: 70, y0: 85, x1: 80, y1: 105 }).has(0)).toBe(false);
  });
  test("empty box selects nothing", () => {
    expect(itemsInBox(boxes, { x0: 300, y0: 300, x1: 400, y1: 400 }).size).toBe(0);
  });
});

describe("extractItemsText", () => {
  test("joins per line with the §4.4 spacing and reports the line range", () => {
    const q = extractItemsText(items, pl, new Set([0, 1, 2, 3]));
    expect(q).toEqual({ lines: { start: 1, end: 2 }, text: "Hello world\nsecond line" });
  });
  test("same lines as extractQuote for the same full set, but every line break kept", () => {
    // Area quotes (tables, figures) keep the PDF's line structure; text-selection quotes unwrap soft breaks.
    const a = extractQuote(items, pl, { item: 0, offset: 0 }, { item: 3, offset: 4 });
    const b = extractItemsText(items, pl, new Set([0, 1, 2, 3]));
    expect(b.lines).toEqual(a.lines);
    expect(b.text.replace(/\n/g, " ")).toBe(a.text.replace(/\n/g, " "));
  });
  test("subset skips other items; separator only if whitespace skipped", () => {
    expect(extractItemsText(items, pl, new Set([2])).text).toBe("second");
    expect(extractItemsText(items, pl, new Set([1, 3]))).toEqual({ lines: { start: 1, end: 2 }, text: "world\nline" });
  });
  test("empty set", () => {
    expect(extractItemsText(items, pl, new Set())).toEqual({ lines: { start: 0, end: 0 }, text: "" });
  });
});
