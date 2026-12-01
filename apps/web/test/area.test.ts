import { describe, expect, test } from "vitest";
import { computePageLines, type TextItemLike, type ViewportLike } from "@pdf-reviewer/core";
import { boxToPercent, buildAreaQuote, percentToViewport } from "../src/pdf/area";

describe("boxToPercent", () => {
  test("rounds outward and keeps integers", () => {
    expect(boxToPercent(10.2, 40.9, 89.1, 59.1, 100, 100)).toEqual([10, 40, 90, 60]);
  });
  test("exact values do not drift (float noise)", () => {
    expect(boxToPercent(30, 30, 70, 70, 100, 100)).toEqual([30, 30, 70, 70]);
    expect(boxToPercent(0.3 * 612, 0.7 * 792, 0.9 * 612, 0.9 * 792, 612, 792)).toEqual([30, 70, 90, 90]);
  });
  test("clamps to 0..100 and accepts reversed corners", () => {
    expect(boxToPercent(150, 120, -20, -5, 100, 100)).toEqual([0, 0, 100, 100]);
  });
  test("scales by page size (origin top-left)", () => {
    expect(boxToPercent(100, 200, 300, 400, 400, 800)).toEqual([25, 25, 75, 50]);
  });
});

describe("percentToViewport / buildAreaQuote", () => {
  const H = 800;
  const vp: ViewportLike = { transform: [1, 0, 0, -1, 0, H], width: 600, height: H };
  const it = (str: string, x: number, y: number): TextItemLike => ({ str, transform: [10, 0, 0, 10, x, H - y], width: str.length * 5, height: 10 });
  const items = [it("top", 60, 100), it("middle", 60, 400), it("bottom", 60, 700)];
  const entry = { page: 1, items, viewport: vp, hasText: true, pageLines: computePageLines(items, vp) };

  test("percent to viewport", () => {
    expect(percentToViewport([10, 40, 90, 60], 600, 800)).toEqual({ x0: 60, y0: 320, x1: 540, y1: 480 });
  });
  test("items in the box -> lines + text", () => {
    expect(buildAreaQuote(1, [5, 40, 90, 60], entry)).toEqual({ page: 1, area: [5, 40, 90, 60], lines: { start: 2, end: 2 }, text: "middle" });
  });
  test("rotated page: the viewport transform maps items (90 degrees)", () => {
    // 90deg rotation: page 800 wide x 600 tall in the viewport; PDF (x, y) -> viewport (y, x).
    const rvp: ViewportLike = { transform: [0, 1, 1, 0, 0, 0], width: 800, height: 600 };
    const ritems: TextItemLike[] = [{ str: "R", transform: [10, 0, 0, 10, 100, 300], width: 5, height: 10 }];
    const e = { page: 1, items: ritems, viewport: rvp, hasText: true, pageLines: computePageLines(ritems, rvp) };
    // item origin in viewport = (300, 100) -> 37.5% x, 16.7% y
    expect(buildAreaQuote(1, [35, 10, 45, 25], e).text).toBe("R");
    expect(buildAreaQuote(1, [0, 0, 30, 100], e).text).toBe("");
  });
  test("empty box on a text page, or no text -> empty text, no lines", () => {
    expect(buildAreaQuote(1, [0, 0, 5, 5], entry)).toEqual({ page: 1, area: [0, 0, 5, 5], text: "" });
    expect(buildAreaQuote(2, [10, 40, 90, 60], null)).toEqual({ page: 2, area: [10, 40, 90, 60], text: "" });
  });
});
