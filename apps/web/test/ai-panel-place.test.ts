import { describe, expect, it } from "vitest";
import { DOCK_DEFAULT_HEIGHT, DOCK_MIN_HEIGHT, SIDE_DEFAULT_WIDTH, SIDE_MIN_WIDTH, parseDockState } from "../src/ai/panel/panelState";

describe("AI panel state (pdf-reviewer:ai-dock)", () => {
  it("defaults to a collapsed dock at the bottom", () => {
    expect(parseDockState(null)).toEqual({ open: false, height: DOCK_DEFAULT_HEIGHT, place: "bottom", width: SIDE_DEFAULT_WIDTH });
  });

  it("reads entries stored before the placement option", () => {
    expect(parseDockState(JSON.stringify({ open: true, height: 300 }))).toEqual({ open: true, height: 300, place: "bottom", width: SIDE_DEFAULT_WIDTH });
  });

  it("reads the placement and the sidebar width", () => {
    expect(parseDockState(JSON.stringify({ open: false, height: 200, place: "side", width: 420.4 }))).toEqual({ open: false, height: 200, place: "side", width: 420 });
  });

  it("reads the separate-window-only placement", () => {
    expect(parseDockState(JSON.stringify({ open: true, height: 200, place: "window", width: 400 })).place).toBe("window");
  });

  it("clamps sizes and ignores junk field by field", () => {
    expect(parseDockState(JSON.stringify({ open: "yes", height: 5, place: "left", width: 10 }))).toEqual({
      open: false,
      height: DOCK_MIN_HEIGHT,
      place: "bottom",
      width: SIDE_MIN_WIDTH,
    });
    expect(parseDockState("{not json")).toEqual(parseDockState(null));
    expect(parseDockState("null")).toEqual(parseDockState(null));
    expect(parseDockState(JSON.stringify({ width: Number.POSITIVE_INFINITY })).width).toBe(SIDE_DEFAULT_WIDTH);
  });
});
