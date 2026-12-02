import { describe, expect, it } from "vitest";
import { stepScale, uiScaleKeyAction } from "../src/app/zoom";

describe("interface size steps (app/zoom.ts)", () => {
  it("moves to the next listed size and stops at the ends", () => {
    expect(stepScale(1, 1)).toBe(1.1);
    expect(stepScale(1, -1)).toBe(0.9);
    expect(stepScale(2, 1)).toBe(2);
    expect(stepScale(0.9, -1)).toBe(0.9);
    // A stored value between two steps goes to the neighbour in that direction.
    expect(stepScale(1.2, 1)).toBe(1.25);
    expect(stepScale(1.2, -1)).toBe(1.1);
  });
});

describe("interface size keys", () => {
  const key = (k: string, code: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = { ctrlKey: true }) => ({
    key: k,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...mods,
  });
  it("Ctrl+= / + / numpad enlarge, Ctrl+- / numpad shrink, Ctrl+0 resets", () => {
    expect(uiScaleKeyAction(key("=", "Equal"), false)).toBe("larger");
    expect(uiScaleKeyAction(key("+", "Equal"), false)).toBe("larger");
    expect(uiScaleKeyAction(key("+", "NumpadAdd"), false)).toBe("larger");
    expect(uiScaleKeyAction(key("-", "Minus"), false)).toBe("smaller");
    expect(uiScaleKeyAction(key("-", "NumpadSubtract"), false)).toBe("smaller");
    expect(uiScaleKeyAction(key("0", "Digit0"), false)).toBe("reset");
    expect(uiScaleKeyAction(key("0", "Numpad0"), false)).toBe("reset");
  });
  it("needs Cmd on macOS, Ctrl elsewhere, and no Alt", () => {
    expect(uiScaleKeyAction(key("=", "Equal", { metaKey: true }), true)).toBe("larger");
    expect(uiScaleKeyAction(key("=", "Equal", { ctrlKey: true }), true)).toBeNull();
    expect(uiScaleKeyAction(key("=", "Equal", { metaKey: true }), false)).toBeNull();
    expect(uiScaleKeyAction(key("=", "Equal", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(uiScaleKeyAction(key("=", "Equal", {}), false)).toBeNull();
    expect(uiScaleKeyAction(key("1", "Digit1"), false)).toBeNull();
  });
});
