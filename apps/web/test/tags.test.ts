import { describe, expect, it } from "vitest";
import { cleanTagLabel, effectiveTags, findTags, insertTagEdit, normalizeTags, tagCss, tagTemplate, typedTagLabel, type TagDef } from "../src/notes/tags";
import { computeLivePreview } from "../src/editor-cm/livePreview";
import { computeFullViewPreview } from "../src/editor-cm/fullViewPreview";
import { DEFAULT_SETTINGS, mergeIntoRaw, normalizeSettings, parseRaw } from "../src/settings/schema";

const TAGS: TagDef[] = [
  { label: "Delete", color: "red", style: "chip" },
  { label: "질문", color: "blue", style: "text" },
  { label: "Mine", color: "#AbCdEf", style: "chip" },
];

describe("tag labels and colours", () => {
  it("cleans labels: brackets, newlines, length", () => {
    expect(cleanTagLabel("  [Delete] ")).toBe("Delete");
    expect(cleanTagLabel("a[b]c\nd")).toBe("abc d");
    expect(cleanTagLabel("x".repeat(50))).toHaveLength(32);
    expect(typedTagLabel("Needs ")).toBe("Needs ");
  });
  it("only preset or #rrggbb colours reach CSS", () => {
    expect(tagCss("red")).toBe("#dc2626");
    expect(tagCss("#AbCdEf")).toBe("#abcdef");
    expect(tagCss("red;background:url(x)")).toBe(tagCss("gray"));
    expect(normalizeTags([{ label: "a", color: "expression(x)", style: "weird" }])).toEqual([{ label: "a", color: "gray", style: "chip" }]);
  });
  it("normalizes stored lists; anything but an array follows the template", () => {
    expect(normalizeTags(undefined)).toBeNull();
    expect(normalizeTags({})).toBeNull();
    expect(normalizeTags([null, 3, { label: "Q", color: "blue", style: "text" }])).toEqual([{ label: "Q", color: "blue", style: "text" }]);
    expect(normalizeTags([])).toEqual([]);
  });
  it("template per language, English fallback; disabled = none; blank labels dropped", () => {
    expect(tagTemplate("ko").map((t) => t.label)).toEqual(["삭제", "수정", "질문", "코멘트"]);
    expect(tagTemplate("xx").map((t) => t.label)).toEqual(["Delete", "Edit", "Question", "Comment"]);
    expect(effectiveTags(null, true, "ko")).toHaveLength(4);
    expect(effectiveTags(null, false, "ko")).toEqual([]);
    expect(effectiveTags([{ label: " ", color: "red", style: "chip" }, TAGS[0]], true, "en")).toEqual([TAGS[0]]);
  });
  it("settings: defaults, round trip, reset by null", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ tags: null, tagsEnabled: true, tagsInToolbar: true });
    const json = mergeIntoRaw(JSON.stringify({ lang: "ko" }), { tags: TAGS, tagsEnabled: false });
    expect(normalizeSettings(parseRaw(json))).toMatchObject({ tags: TAGS, tagsEnabled: false });
    expect(parseRaw(mergeIntoRaw(json, { tags: null })).tags).toBeUndefined();
  });
});

describe("findTags", () => {
  it("matches known labels case-insensitively, with inner spaces trimmed", () => {
    const text = "[delete] this and [ 질문 ] and [Other] [Mine]";
    expect(findTags(text, TAGS).map((m) => text.slice(m.from, m.to))).toEqual(["[delete]", "[ 질문 ]", "[Mine]"]);
  });
  it("skips escapes, links and reference definitions", () => {
    const text = "\\[Delete] [Delete](http://x) [Delete][1]\n[Delete]: http://x\nok [Delete]: yes";
    expect(findTags(text, TAGS).map((m) => m.from)).toEqual([text.lastIndexOf("[Delete]")]);
  });
  it("nothing without tags", () => {
    expect(findTags("[Delete]", [])).toEqual([]);
  });
});

describe("tags in the live preview", () => {
  const tagSpecs = (lp: ReturnType<typeof computeLivePreview>, text: string) =>
    lp.inline.filter((s) => s.type === "tag").map((s) => ({ text: text.slice((s as { from: number }).from, (s as { to: number }).to), chip: (s as { chip: boolean }).chip }));

  it("chip hides the brackets; text style keeps them", () => {
    const text = "[Delete] the line. [질문] why?";
    const lp = computeLivePreview(text, [], TAGS);
    expect(tagSpecs(lp, text)).toEqual([
      { text: "Delete", chip: true },
      { text: "[질문]", chip: false },
    ]);
    const hidden = lp.inline.filter((s) => s.type === "hide").map((s) => (s as { from: number }).from);
    expect(hidden).toEqual([0, 7]);
  });
  it("a chip being edited shows its brackets, still coloured", () => {
    const text = "x [Delete] y";
    const lp = computeLivePreview(text, [{ from: 4, to: 4 }], TAGS);
    expect(tagSpecs(lp, text)).toEqual([{ text: "[Delete]", chip: false }]);
    expect(lp.inline.some((s) => s.type === "hide")).toBe(false);
  });
  it("not inside code, task boxes or quote cards; inside emphasis and headings", () => {
    const text = ["`[Delete]` **[Delete]**", "## [Delete] head", "```", "[Delete]", "```", "line 3", "```", "[Delete]", "```"].join("\n");
    const lp = computeLivePreview(text, [], TAGS);
    const froms = lp.inline.filter((s) => s.type === "tag").map((s) => (s as { from: number }).from);
    expect(froms).toEqual([text.indexOf("[Delete]**") + 1, text.indexOf("## [Delete]") + 4]);
  });
  it("no tags = no tag specs (default argument)", () => {
    expect(computeLivePreview("[Delete]", []).inline.filter((s) => s.type === "tag")).toEqual([]);
  });
  it("full view passes the tags to every section with full-text offsets", () => {
    const text = "# Review\n\n---\n[2p]\n[Delete] here\n";
    const fv = computeFullViewPreview(text, TAGS);
    const tag = fv.inline.find((s) => s.type === "tag") as { from: number; to: number };
    expect(text.slice(tag.from, tag.to)).toBe("Delete");
  });
});

describe("insertTagEdit", () => {
  it("adds a space before a word and after the tag; caret after", () => {
    expect(insertTagEdit("word", { from: 4, to: 4 }, "Delete")).toEqual({ from: 4, to: 4, insert: " [Delete] ", selFrom: 14, selTo: 14 });
    expect(insertTagEdit("", { from: 0, to: 0 }, "질문")).toEqual({ from: 0, to: 0, insert: "[질문] ", selFrom: 5, selTo: 5 });
  });
  it("reuses a following space; keeps a selection, shifted", () => {
    expect(insertTagEdit("a\n b", { from: 2, to: 2 }, "Q")).toEqual({ from: 2, to: 2, insert: "[Q]", selFrom: 6, selTo: 6 });
    expect(insertTagEdit("fix this", { from: 4, to: 8 }, "Q")).toEqual({ from: 4, to: 4, insert: "[Q] ", selFrom: 8, selTo: 12 });
  });
  it("blank label: nothing", () => {
    expect(insertTagEdit("x", { from: 0, to: 0 }, " [] ")).toBeNull();
  });
});
