import { describe, expect, it } from "vitest";
import { spreadRowEnd, spreadRowStart, stepSpread } from "../src/pdf/spread";

describe("two-page spread arithmetic", () => {
  it("single page: rows are pages, steps are one page", () => {
    expect(spreadRowStart(3, "none")).toBe(3);
    expect(spreadRowEnd(3, "none", 5)).toBe(3);
    expect(stepSpread(3, 1, "none", 5)).toBe(4);
    expect(stepSpread(3, -1, "none", 5)).toBe(2);
  });

  it("odd spreads (1-2, 3-4, 5): PageDown / PageUp move two pages from either side", () => {
    expect([1, 2, 3, 4, 5].map((p) => spreadRowStart(p, "odd"))).toEqual([1, 1, 3, 3, 5]);
    expect(spreadRowEnd(5, "odd", 5)).toBe(5);
    expect(stepSpread(1, 1, "odd", 5)).toBe(3);
    expect(stepSpread(2, 1, "odd", 5)).toBe(3);
    expect(stepSpread(3, 1, "odd", 5)).toBe(5);
    expect(stepSpread(4, -1, "odd", 5)).toBe(1);
    expect(stepSpread(3, -1, "odd", 5)).toBe(1);
    expect(stepSpread(2, -1, "odd", 5)).toBe(1); // already on the first spread: its left page
  });

  it("even spreads (1, 2-3, 4-5): the cover is its own row", () => {
    expect([1, 2, 3, 4, 5].map((p) => spreadRowStart(p, "even"))).toEqual([1, 2, 2, 4, 4]);
    expect(stepSpread(1, 1, "even", 5)).toBe(2);
    expect(stepSpread(3, 1, "even", 5)).toBe(4);
    expect(stepSpread(5, 1, "even", 5)).toBe(4); // last spread: stays
    expect(stepSpread(4, -1, "even", 5)).toBe(2);
    expect(stepSpread(2, -1, "even", 5)).toBe(1);
  });

  it("unknown page count does not clamp forward", () => {
    expect(stepSpread(3, 1, "odd", 0)).toBe(5);
  });
});
