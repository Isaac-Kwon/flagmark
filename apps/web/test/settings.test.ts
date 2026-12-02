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
  it("tabIndent defaults to 2 and accepts only 0, 2 and 4", () => {
    expect(DEFAULT_SETTINGS.tabIndent).toBe(2);
    expect(normalizeSettings({}).tabIndent).toBe(2);
    for (const v of [0, 2, 4]) expect(normalizeSettings({ tabIndent: v }).tabIndent).toBe(v);
    for (const v of [1, 3, 8, "4", null, true]) expect(normalizeSettings({ tabIndent: v }).tabIndent).toBe(2);
  });

  it("uiScale (interface size) defaults to 1 and keeps 0.8–2", () => {
    expect(DEFAULT_SETTINGS.uiScale).toBe(1);
    expect(normalizeSettings({ uiScale: 1.5 }).uiScale).toBe(1.5);
    expect(normalizeSettings({ uiScale: 3 }).uiScale).toBe(1);
    expect(normalizeSettings({ uiScale: "1.5" }).uiScale).toBe(1);
  });
  it("uiStyle defaults to professional, accepts the known styles and ignores junk", () => {
    expect(DEFAULT_SETTINGS.uiStyle).toBe("professional");
    expect(normalizeSettings({}).uiStyle).toBe("professional");
    expect(normalizeSettings({ uiStyle: "fancy" }).uiStyle).toBe("fancy");
    expect(normalizeSettings({ uiStyle: "minimal" }).uiStyle).toBe("minimal");
    expect(normalizeSettings({ uiStyle: "windows95" }).uiStyle).toBe("professional");
    expect(normalizeSettings({ uiStyle: 3 }).uiStyle).toBe("professional");
    expect(normalizeSettings({ uiStyle: "toString" }).uiStyle).toBe("professional");
    expect(parseRaw(mergeIntoRaw(JSON.stringify({ theme: "dark" }), { uiStyle: "minimal" }))).toEqual({ theme: "dark", uiStyle: "minimal" });
  });
  it("migrates the pre-rename style ids (overleaf / macos / notion)", () => {
    expect(normalizeSettings({ uiStyle: "overleaf" }).uiStyle).toBe("professional");
    expect(normalizeSettings({ uiStyle: "macos" }).uiStyle).toBe("fancy");
    expect(normalizeSettings({ uiStyle: "notion" }).uiStyle).toBe("minimal");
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
  it("full view settings: Formatted, follow and split on by default; invalid values fall back", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ fullViewFormatted: true, fullViewFollow: true, notesFullViewSplit: true });
    // Independent of the per-page editor mode (prettyEditor stays off by default, §8.1).
    expect(DEFAULT_SETTINGS.prettyEditor).toBe(false);
    expect(normalizeSettings({ fullViewFormatted: false, fullViewFollow: false, notesFullViewSplit: false })).toMatchObject({
      fullViewFormatted: false,
      fullViewFollow: false,
      notesFullViewSplit: false,
    });
    expect(normalizeSettings({ fullViewFormatted: "no", fullViewFollow: 0, notesFullViewSplit: null })).toMatchObject({
      fullViewFormatted: true,
      fullViewFollow: true,
      notesFullViewSplit: true,
    });
    const raw = JSON.stringify({ prettyEditor: true, other: 1 });
    expect(parseRaw(mergeIntoRaw(raw, { fullViewFormatted: false }))).toEqual({ prettyEditor: true, other: 1, fullViewFormatted: false });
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

describe("PDF view layout settings", () => {
  it("default to continuous scrolling and a single page", () => {
    expect(DEFAULT_SETTINGS.pdfScroll).toBe("continuous");
    expect(DEFAULT_SETTINGS.pdfSpread).toBe("none");
    expect(normalizeSettings({}).pdfScroll).toBe("continuous");
    expect(normalizeSettings({}).pdfSpread).toBe("none");
  });
  it("accept the known values", () => {
    expect(normalizeSettings({ pdfScroll: "page" }).pdfScroll).toBe("page");
    for (const m of ["none", "odd", "even"]) expect(normalizeSettings({ pdfSpread: m }).pdfSpread).toBe(m);
  });
  it("ignore junk values", () => {
    const s = normalizeSettings({ pdfScroll: "horizontal", pdfSpread: 2 });
    expect(s.pdfScroll).toBe("continuous");
    expect(s.pdfSpread).toBe("none");
    expect(normalizeSettings({ pdfScroll: true, pdfSpread: null }).pdfScroll).toBe("continuous");
  });
  it("merge keeps other keys", () => {
    const json = mergeIntoRaw(JSON.stringify({ theme: "dark" }), { pdfSpread: "even" });
    expect(parseRaw(json)).toEqual({ theme: "dark", pdfSpread: "even" });
  });
});
