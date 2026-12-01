import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, mergeIntoRaw, migrateLegacy, normalizeSettings, parseRaw, reviewerOrNull } from "../src/settings/schema";
import { countNotePages, recordBytes, sumRecordBytes } from "../src/storage/dataSize";

describe("settings schema", () => {
  it("defaults when missing or corrupt, with copy as the PDF storage mode", () => {
    expect(normalizeSettings(parseRaw(null))).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(parseRaw("{nope"))).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.pdfStorage).toBe("copy");
  });
  it("rejects invalid values field by field", () => {
    const s = normalizeSettings({ fontScale: 9, pdfStorage: "x", highContrast: "yes", reviewerName: 3, monospace: true });
    expect(s.fontScale).toBe(1);
    expect(s.pdfStorage).toBe("copy");
    expect(s.highContrast).toBe(false);
    expect(s.reviewerName).toBe("");
    expect(s.monospace).toBe(true);
  });
  it("uiStyle defaults to overleaf, accepts the known styles and ignores junk", () => {
    expect(DEFAULT_SETTINGS.uiStyle).toBe("overleaf");
    expect(normalizeSettings({}).uiStyle).toBe("overleaf");
    expect(normalizeSettings({ uiStyle: "macos" }).uiStyle).toBe("macos");
    expect(normalizeSettings({ uiStyle: "notion" }).uiStyle).toBe("notion");
    expect(normalizeSettings({ uiStyle: "windows95" }).uiStyle).toBe("overleaf");
    expect(normalizeSettings({ uiStyle: 3 }).uiStyle).toBe("overleaf");
    expect(parseRaw(mergeIntoRaw(JSON.stringify({ theme: "dark" }), { uiStyle: "notion" }))).toEqual({ theme: "dark", uiStyle: "notion" });
  });
  it("merge keeps keys written by other modules", () => {
    const raw = JSON.stringify({ lang: "ko", prettyEditor: true, other: 1 });
    const out = parseRaw(mergeIntoRaw(raw, { reviewerName: "J. Doe", fontScale: 1.3 }));
    expect(out).toEqual({ lang: "ko", prettyEditor: true, other: 1, reviewerName: "J. Doe", fontScale: 1.3 });
    expect(parseRaw(mergeIntoRaw(raw, { lineOverlay: null })).lineOverlay).toBeUndefined();
  });
  it("migrates the legacy monospace key once, never overriding the new field", () => {
    expect(parseRaw(migrateLegacy(JSON.stringify({ lang: "de" }), "1")).monospace).toBe(true);
    expect(parseRaw(migrateLegacy(null, "0")).monospace).toBe(false);
    expect(migrateLegacy(JSON.stringify({ monospace: false }), "1")).toBeNull();
    expect(migrateLegacy("{}", null)).toBeNull();
  });
  it("theme and accent: merge-safe defaults, invalid values fall back", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.accent).toBe("blue");
    // Older settings JSON without the fields keeps every other value.
    const old = normalizeSettings(parseRaw(JSON.stringify({ reviewerName: "J. Doe", highContrast: true })));
    expect(old).toMatchObject({ reviewerName: "J. Doe", highContrast: true, theme: "system", accent: "blue" });
    expect(normalizeSettings({ theme: "dark", accent: "green" })).toMatchObject({ theme: "dark", accent: "green" });
    expect(normalizeSettings({ theme: "sepia", accent: "#ff0000" })).toMatchObject({ theme: "system", accent: "blue" });
    const raw = JSON.stringify({ lang: "ko", other: 1 });
    expect(parseRaw(mergeIntoRaw(raw, { theme: "light", accent: "rose" }))).toEqual({ lang: "ko", other: 1, theme: "light", accent: "rose" });
  });
  it("blank reviewer names become null", () => {
    expect(reviewerOrNull("  ")).toBeNull();
    expect(reviewerOrNull(" J. Doe ")).toBe("J. Doe");
  });
});

describe("own data size", () => {
  it("counts key and JSON bytes in UTF-8", () => {
    expect(recordBytes("ab", { a: 1 })).toBe(2 + '{"a":1}'.length);
    expect(recordBytes("k", "한")).toBe(1 + 5); // quotes + 3 bytes
    expect(sumRecordBytes([["a", 1], ["b", 22]])).toBe(2 + 3);
  });
  it("counts only non-blank note pages", () => {
    expect(countNotePages({ 1: "x", 2: "  ", 3: "y" })).toBe(2);
    expect(countNotePages(undefined)).toBe(0);
  });
});
