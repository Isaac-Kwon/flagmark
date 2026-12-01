import { describe, expect, it } from "vitest";
import { exportReview } from "@pdf-reviewer/core";
import { fullViewSections, locatePage, sectionAt } from "../src/notes/fullViewSections";
import { computeFullViewPreview } from "../src/editor-cm/fullViewPreview";

const SHA = "b9894c45" + "0".repeat(56);

function review(notes: Array<[number, string]>): string {
  return exportReview({
    pdfFileName: "doc.pdf",
    pdfSha256: SHA,
    notes: new Map(notes),
    history: [],
    exporter: null,
    now: new Date(Date.UTC(2026, 11, 1, 3, 4)),
    tzOffsetMinutes: 540,
  }).text;
}

const QUOTE = "line 5\n```\nquoted text\n```\ncomment **bold**";

describe("fullViewSections", () => {
  const text = review([
    [3, "third page"],
    [1, QUOTE],
    // A `---` + `[Np]` lookalike inside a fence must not split the section (parser rule).
    [7, "```\n---\n[9p]\n```\nafter"],
  ]);
  const secs = fullViewSections(text);

  it("tiles the text: header, pages in order, history", () => {
    expect(secs.map((s) => [s.kind, s.page])).toEqual([
      ["header", null],
      ["page", 1],
      ["page", 3],
      ["page", 7],
      ["history", null],
    ]);
    expect(secs[0].from).toBe(0);
    for (let i = 1; i < secs.length; i++) expect(secs[i].from).toBe(secs[i - 1].to);
    expect(secs[secs.length - 1].to).toBe(text.length);
    expect(secs.map((s) => text.slice(s.from, s.to)).join("")).toBe(text);
  });

  it("starts each page body after its `---` + `[Np]` lines", () => {
    const p1 = secs[1];
    expect(text.slice(p1.from, p1.bodyFrom)).toBe("---\n[1p]\n");
    expect(text.slice(p1.bodyFrom, p1.to)).toBe(QUOTE + "\n\n");
    expect(text.slice(secs[3].bodyFrom, secs[3].to)).toBe("```\n---\n[9p]\n```\nafter\n\n");
    expect(text.slice(secs[4].bodyFrom).startsWith("## Export history\n")).toBe(true);
  });

  it("text without boundaries is one header section", () => {
    expect(fullViewSections("")).toEqual([{ kind: "header", page: null, from: 0, to: 0, bodyFrom: 0 }]);
    expect(fullViewSections("just text")).toHaveLength(1);
  });

  it("locatePage: exact section, else where the page would appear", () => {
    expect(locatePage(secs, 3)).toEqual({ index: 2, exact: true });
    expect(locatePage(secs, 2)).toEqual({ index: 2, exact: false }); // before page 3
    expect(locatePage(secs, 9)).toEqual({ index: 4, exact: false }); // before the history
    expect(locatePage(fullViewSections("x"), 4)).toEqual({ index: 0, exact: false });
  });

  it("sectionAt maps offsets to sections", () => {
    expect(sectionAt(secs, 0)).toBe(0);
    expect(sectionAt(secs, secs[2].from)).toBe(2);
    expect(sectionAt(secs, secs[2].to - 1)).toBe(2);
    expect(sectionAt(secs, text.length + 5)).toBe(4);
  });
});

describe("computeFullViewPreview", () => {
  const text = review([
    [1, QUOTE],
    [2, "# Heading\n\n- item"],
  ]);
  const fv = computeFullViewPreview(text);

  it("one heading widget per page covering `---` and `[Np]`", () => {
    expect(fv.pageHeads.map((h) => [h.page, text.slice(h.from, h.to)])).toEqual([
      [1, "---\n[1p]"],
      [2, "---\n[2p]"],
    ]);
    expect(fv.rules.map((r) => text.slice(r.from, r.to))).toEqual(["---"]);
  });

  it("quote cards carry their section's page and full-text offsets", () => {
    expect(fv.cards).toHaveLength(1);
    const c = fv.cards[0];
    expect(c.page).toBe(1);
    expect(c.text).toBe("quoted text");
    expect(text.slice(c.from, c.to)).toBe("line 5\n```\nquoted text\n```");
  });

  it("inline decorations are shifted into the full text (headings, bold, bullets, review header)", () => {
    const marks = fv.inline.filter((s) => s.type === "mark").map((s) => s.type === "mark" && text.slice(s.from, s.to));
    expect(marks).toContain("**bold**");
    const lines = fv.inline.filter((s) => s.type === "line").map((s) => s.type === "line" && [s.cls, text.slice(s.at, text.indexOf("\n", s.at))]);
    expect(lines).toContainEqual(["cm-md-h1", "# Heading"]);
    expect(lines).toContainEqual(["cm-md-h1", text.split("\n")[0]]); // "# review: doc.pdf · …"
    expect(lines).toContainEqual(["cm-md-h2", "## Export history"]);
    const bullets = fv.inline.filter((s) => s.type === "bullet").map((s) => s.type === "bullet" && text.slice(s.from, s.to));
    expect(bullets).toEqual(["-", "-"]); // "- item" and the history entry
  });

  it("never decorates across a page boundary", () => {
    for (const s of fv.inline) {
      const from = s.type === "line" ? s.at : s.from;
      for (const h of fv.pageHeads) expect(from >= h.from && from < h.to).toBe(false);
    }
  });
});
