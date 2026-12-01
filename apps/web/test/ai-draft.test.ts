import { describe, expect, it } from "vitest";
import { parseNote } from "@pdf-reviewer/core";
import { chunkPages } from "../src/ai/tasks";
import {
  ASPECTS,
  DEFAULT_ASPECTS,
  MAX_PER_CHUNK,
  chunkPageNumbers,
  cleanQuote,
  draftChunkBudget,
  draftPrompt,
  draftSchema,
  draftSystem,
  locateExcerpt,
  mergeSuggestions,
  normalizeAspects,
  pageRange,
  suggestionBlock,
  unquote,
  validateSuggestions,
  findQuoteInPages,
  placeSuggestion,
  type Suggestion,
} from "../src/ai/draft";

const P1 = ["Introduction", "We mesure the  effect of the drug", "on 120 patients (see Table 3).", "Results follow."];
const P2 = ["Table 2: Outcomes", "Out of 12O patients, 60 improved.", "총 환자 수는 120명이다."];
const PAGES = new Map<number, readonly string[]>([
  [1, P1],
  [2, P2],
]);

describe("prompt and schema", () => {
  it("lists only the chosen aspects and the key rules", () => {
    const s = draftSystem(["typo", "clarity"]);
    expect(s).toContain("- typo:");
    expect(s).toContain("- clarity:");
    expect(s).not.toContain("- terminology:");
    expect(s).toContain(`At most ${MAX_PER_CHUNK}`);
    expect(s).toContain("copied character for character");
    expect(s).toContain("without the \"N| \" line prefixes");
    expect(s).toContain("in the language of the document");
    expect(s).toContain("No praise");
  });
  it("defaults to the first three aspects", () => {
    expect(DEFAULT_ASPECTS).toEqual(["typo", "consistency", "terminology"]);
    expect(normalizeAspects([])).toEqual(["typo", "consistency", "terminology"]);
    expect(normalizeAspects(["clarity", "typo", "typo"])).toEqual(["typo", "clarity"]);
  });
  it("wraps the chunk in the user message", () => {
    const p = draftPrompt(ASPECTS, "p.1\n1| x", 2, 3);
    expect(p.user).toBe("Document text (part 2 of 3):\n<document>\np.1\n1| x\n</document>");
    expect(draftPrompt(ASPECTS, "c", 1, 1).user.startsWith("Document text:\n")).toBe(true);
  });
  it("schema restricts aspects to the selection and requires all fields", () => {
    const sc = draftSchema(["consistency"]) as any;
    const items = sc.properties.comments.items;
    expect(items.properties.aspect.enum).toEqual(["consistency"]);
    expect(items.properties.page.type).toBe("integer");
    expect(items.required).toEqual(["page", "quote", "comment", "aspect"]);
    expect(items.additionalProperties).toBe(false);
    expect(sc.additionalProperties).toBe(false);
  });
  it("budget leaves room for the system prompt", () => {
    expect(draftChunkBudget(8000, DEFAULT_ASPECTS)).toBeLessThan(8000 - draftSystem(DEFAULT_ASPECTS).length);
    expect(draftChunkBudget(10, DEFAULT_ASPECTS)).toBe(1000);
  });
});

describe("chunkPageNumbers", () => {
  it("reads the p.N header lines of a chunk", () => {
    const chunks = chunkPages(
      [
        { page: 1, lines: P1 },
        { page: 2, lines: P2 },
      ],
      100_000,
    );
    expect(chunkPageNumbers(chunks[0])).toEqual([1, 2]);
  });
  it("lists a page split over chunks once per chunk", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line number ${i} with some text`);
    const chunks = chunkPages([{ page: 7, lines }], 400);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(chunkPageNumbers(c)).toEqual([7]);
    // A text line starting with "p.3" is prefixed by its number, so it is not a header.
    expect(chunkPageNumbers("p.1\n1| p.3\n2| x")).toEqual([1]);
  });
});

describe("cleanQuote / locateExcerpt", () => {
  it("strips line prefixes; unquote removes surrounding quotation marks", () => {
    expect(cleanQuote("2| We mesure the\n3| on 120")).toBe("We mesure the\non 120");
    expect(cleanQuote("  plain ")).toBe("plain");
    expect(unquote("“We mesure”")).toBe("We mesure");
    expect(unquote('"x y"')).toBe("x y");
    expect(unquote("no marks")).toBeNull();
  });
  it("returns the page's own text for just the excerpt, with the line range", () => {
    expect(locateExcerpt(P1, "We mesure the effect")).toEqual({ lines: { start: 2, end: 2 }, text: "We mesure the  effect" });
    expect(locateExcerpt(P1, "the drug on 120 patients")).toEqual({ lines: { start: 2, end: 3 }, text: "the drug\non 120 patients" });
    expect(locateExcerpt(P2, "총 환자 수는")).toEqual({ lines: { start: 3, end: 3 }, text: "총 환자 수는" });
  });
  it("handles regex characters and fails for text not on the page", () => {
    expect(locateExcerpt(P1, "(see Table 3).")).toEqual({ lines: { start: 3, end: 3 }, text: "(see Table 3)." });
    expect(locateExcerpt(P1, "We measure the effect")).toBeNull();
    expect(locateExcerpt(P1, "ab")).toBeNull();
  });
});

describe("validateSuggestions", () => {
  it("keeps valid suggestions with app line numbers and the page's text", () => {
    const r = validateSuggestions(
      {
        comments: [
          { page: 1, quote: "We mesure the", comment: "mesure → measure", aspect: "typo" },
          { page: 2, quote: "Out of 12O patients", comment: "12O has a letter O; Table 2 vs 120 on p.1.", aspect: "consistency" },
        ],
      },
      PAGES,
      DEFAULT_ASPECTS,
    );
    expect(r.dropped).toBe(0);
    expect(r.invalid).toBe(0);
    expect(r.suggestions).toHaveLength(2);
    expect(r.suggestions[0]).toMatchObject({ page: 1, lines: { start: 2, end: 2 }, quote: "We mesure the", comment: "mesure → measure", aspect: "typo" });
    expect(r.suggestions[1].lines).toEqual({ start: 2, end: 2 });
  });
  it("drops quotes that are not on the given page and counts them", () => {
    const r = validateSuggestions(
      {
        comments: [
          { page: 1, quote: "Out of 12O patients", comment: "wrong page", aspect: "typo" },
          { page: 1, quote: "We measure the effect", comment: "paraphrased", aspect: "typo" },
          { page: 2, quote: "60 improved", comment: "ok", aspect: "consistency" },
        ],
      },
      PAGES,
      DEFAULT_ASPECTS,
    );
    expect(r.dropped).toBe(2);
    expect(r.suggestions.map((s) => s.comment)).toEqual(["ok"]);
    // Not thrown away: kept with the model's text and page for the runner to look elsewhere / show.
    expect(r.unplaced.map((u) => [u.page, u.quote, u.comment])).toEqual([
      [1, "Out of 12O patients", "wrong page"],
      [1, "We measure the effect", "paraphrased"],
    ]);
  });
  it("keeps quotes on pages outside the chunk (or without a page) as unplaced", () => {
    const r = validateSuggestions(
      { comments: [{ page: 9, quote: "We mesure", comment: "c", aspect: "typo" }, { page: 1.5, quote: "We mesure", comment: "c", aspect: "typo" }] },
      PAGES,
      DEFAULT_ASPECTS,
    );
    expect(r.invalid).toBe(0);
    expect(r.unplaced.map((u) => u.page)).toEqual([9, null]);
  });
  it("finds a quote on another page, nearest pages first", () => {
    const pages = [...PAGES].map(([page, lines]) => ({ page, lines }));
    expect(findQuoteInPages(pages, "Out of 12O patients", 1)).toMatchObject({ page: 2, lines: { start: 2, end: 2 } });
    expect(findQuoteInPages(pages, "not in the document", 1)).toBeNull();
    const u = { key: "u", page: 1, quote: "Out of 12O patients", comment: "typo", aspect: "typo" as const };
    expect(placeSuggestion(u, findQuoteInPages(pages, u.quote, 1)!)).toMatchObject({ page: 2, claimedPage: 1, quote: "Out of 12O patients", comment: "typo" });
  });
  it("counts unselected aspects and malformed entries as invalid", () => {
    const r = validateSuggestions(
      {
        comments: [
          { page: 1, quote: "We mesure", comment: "c", aspect: "clarity" },
          { page: 1, quote: "We mesure", comment: "  ", aspect: "typo" },
          { page: 1, quote: "", comment: "c", aspect: "typo" },
          null,
          "x",
        ],
      },
      PAGES,
      DEFAULT_ASPECTS,
    );
    expect(r.invalid).toBe(5);
    expect(r.suggestions).toEqual([]);
  });
  it("tries the quote without added quotation marks", () => {
    const r = validateSuggestions([{ page: 1, quote: "“We mesure the”", comment: "c", aspect: "typo" }], PAGES, DEFAULT_ASPECTS);
    expect(r.suggestions[0]?.quote).toBe("We mesure the");
  });
  it("accepts page strings, aspect case and line prefixes in quotes", () => {
    const r = validateSuggestions([{ page: "p.1", quote: "3| on 120 patients", comment: "c", aspect: "Typo" }], PAGES, DEFAULT_ASPECTS);
    expect(r.suggestions[0]).toMatchObject({ page: 1, lines: { start: 3, end: 3 }, quote: "on 120 patients" });
  });
  it("removes duplicates (same page, lines and comment) and caps the count", () => {
    const dup = { page: 1, quote: "We mesure", comment: "Typo.", aspect: "typo" };
    const r = validateSuggestions({ comments: [dup, { ...dup, quote: "mesure the" }, { ...dup, comment: "Other." }] }, PAGES, DEFAULT_ASPECTS);
    expect(r.suggestions.map((s) => s.comment)).toEqual(["Typo.", "Other."]);
    const many = Array.from({ length: 30 }, (_, i) => ({ ...dup, comment: `c${i}` }));
    expect(validateSuggestions({ comments: many }, PAGES, DEFAULT_ASPECTS).suggestions).toHaveLength(MAX_PER_CHUNK);
  });
  it("returns nothing for garbage", () => {
    expect(validateSuggestions(null, PAGES, DEFAULT_ASPECTS)).toEqual({ suggestions: [], dropped: 0, invalid: 0, unplaced: [] });
    expect(validateSuggestions({ comments: {} }, PAGES, DEFAULT_ASPECTS).suggestions).toEqual([]);
  });
});

describe("mergeSuggestions", () => {
  const s = (page: number, start: number, comment: string): Suggestion => ({
    key: `${page}:${start}-${start}:${comment}`,
    page,
    lines: { start, end: start },
    quote: "q",
    comment,
    aspect: "typo",
  });
  it("sorts by page and line and skips keys already present", () => {
    const out = mergeSuggestions([s(2, 5, "a"), s(1, 9, "b")], [s(1, 3, "c"), s(2, 5, "a")]);
    expect(out.map((x) => x.comment)).toEqual(["c", "b", "a"]);
  });
});

describe("suggestionBlock", () => {
  it("looks like a user-inserted quote followed by the comment", () => {
    const b = suggestionBlock({ lines: { start: 2, end: 3 }, quote: "the drug\non 120 patients" }, "  Which drug? \n");
    expect(b).toBe("line 2-3\n```\nthe drug\non 120 patients\n```\n\nWhich drug?");
    const st = parseNote(b + "\n");
    expect(st.comments).toHaveLength(1);
    expect(st.comments[0].quote.head.line).toEqual({ start: 2, end: 3 });
    expect(st.comments[0].quote.fence.content).toBe("the drug\non 120 patients");
    expect(st.comments[0].body).toBe("Which drug?");
  });
  it("uses a longer fence for quotes with backticks and a single line number", () => {
    expect(suggestionBlock({ lines: { start: 4, end: 4 }, quote: "use ```x```" }, "c")).toBe("line 4\n````\nuse ```x```\n````\n\nc");
  });
});

describe("pageRange", () => {
  it("covers all, current and from–to (clamped, swapped)", () => {
    expect(pageRange("all", 3, 2, 1, 1)).toEqual([1, 2, 3]);
    expect(pageRange("current", 10, 4, 1, 1)).toEqual([4]);
    expect(pageRange("current", 3, 9, 1, 1)).toEqual([3]);
    expect(pageRange("range", 10, 1, 7, 5)).toEqual([5, 6, 7]);
    expect(pageRange("range", 10, 1, 0, 99)).toHaveLength(10);
    expect(pageRange("range", 10, 1, NaN, 2)).toEqual([1, 2]);
    expect(pageRange("all", 0, 1, 1, 1)).toEqual([]);
  });
});
