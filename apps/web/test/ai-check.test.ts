import { describe, expect, it } from "vitest";
import { parseNote } from "@pdf-reviewer/core";
import {
  CHECK_SCHEMA,
  CHECK_SYSTEM,
  VERDICTS,
  batchCheckItems,
  buildCheckItem,
  buildMovedCheckItem,
  checkPrompt,
  collectQuotedComments,
  formatCheckItem,
  isFatalAiErrorKind,
  parseCheckResults,
  planVerdictInsertion,
  shrinkContext,
  verdictLine,
  type CheckItem,
} from "../src/ai/check";

const NOTE3 = [
  "Page comment.",
  "",
  "line 2",
  "```",
  "The quick brown fox",
  "```",
  "",
  "Typo: fox should be dog.",
  "Second line of the body.",
  "",
  "line 4-5",
  "```",
  "jumps over",
  "the lazy dog",
  "```",
  "",
].join("\n");

const NOTE7 = ["area 10,20,30,40", "```", "```", "", "line 1", "```", "Just a quote", "```", ""].join("\n");

const PAGE3 = ["Header", "The quick brown fox", "jumped over", "the lazy", "dog and the cat", "Footer"];

describe("collectQuotedComments", () => {
  it("collects quoted comments in page order with ids, bodies and head ranges", () => {
    const notes = new Map([
      [7, NOTE7],
      [3, NOTE3],
      [5, "just a page comment"],
    ]);
    const cs = collectQuotedComments(notes);
    expect(cs.map((c) => c.id)).toEqual(["p3-c0", "p3-c1", "p7-c1"]);
    expect(cs[0]).toMatchObject({ page: 3, index: 0, quote: "The quick brown fox", body: "Typo: fox should be dog.\nSecond line of the body.", lines: { start: 2, end: 2 } });
    expect(cs[1]).toMatchObject({ quote: "jumps over\nthe lazy dog", body: "", lines: { start: 4, end: 5 } });
    // The empty area quote with no body is skipped; the quote-only comment is kept.
    expect(cs[2]).toMatchObject({ page: 7, quote: "Just a quote", body: "" });
  });
  it("returns nothing for notes without quote blocks", () => {
    expect(collectQuotedComments(new Map([[1, "text"]]))).toEqual([]);
  });
});

describe("buildCheckItem", () => {
  const [c0, c1] = collectQuotedComments(new Map([[3, NOTE3]]));
  it("finds an unchanged quote and gives context around it", () => {
    const it = buildCheckItem(c0, PAGE3);
    expect(it.found).toBe(true);
    expect(it.foundLines).toEqual({ start: 2, end: 2 });
    expect(it.context.split("\n")[0]).toBe("p.3");
    expect(it.context).toContain("2| The quick brown fox");
    expect(it.context).toContain("6| Footer");
  });
  it("marks a changed quote as not found", () => {
    const it = buildCheckItem(c1, PAGE3);
    expect(it.found).toBe(false);
    expect(it.foundLines).toBeNull();
    expect(it.context).toContain("3| jumped over");
  });
  it("a quote that moved to another page is checked there (found_on_page)", () => {
    const page5 = ["Intro", "Some text", "The quick brown fox", "more"];
    const it = buildMovedCheckItem(c0, 5, page5, { start: 3, end: 3 });
    expect(it).toMatchObject({ page: 3, found: true, foundPage: 5, foundLines: { start: 3, end: 3 } });
    expect(it.context.split("\n")[0]).toBe("p.5");
    expect(formatCheckItem(it)).toContain('found_on_page="5"');
    expect(formatCheckItem(buildCheckItem(c0, PAGE3))).not.toContain("found_on_page");
  });
  it("uses an empty context when the page does not exist", () => {
    const it = buildCheckItem(c0, null);
    expect(it).toMatchObject({ found: false, foundLines: null, context: "" });
    expect(formatCheckItem(it)).toContain("does not exist in the new edition");
  });
  it("limits the context to the pad around the quote", () => {
    const long = Array.from({ length: 80 }, (_, i) => `line text ${i + 1}`);
    long[39] = "The quick brown fox";
    const it = buildCheckItem(c0, long);
    expect(it.foundLines).toEqual({ start: 40, end: 40 });
    const nums = it.context
      .split("\n")
      .slice(1)
      .map((l) => Number(l.split("|")[0]));
    expect(nums[0]).toBe(28);
    expect(nums[nums.length - 1]).toBe(52);
  });
});

function item(id: string, ctxLen: number): CheckItem {
  return { id, page: 1, index: 0, quote: "q", body: "b", lines: null, found: true, foundLines: null, foundPage: null, context: "p.1\n" + "1| " + "x".repeat(ctxLen) };
}

describe("prompt and batching", () => {
  it("formats an item with id, page, found flag, quote, comment and context", () => {
    const [c0] = collectQuotedComments(new Map([[3, NOTE3]]));
    const text = formatCheckItem(buildCheckItem(c0, PAGE3));
    expect(text).toContain('<item id="p3-c0" page="3" quote_found_verbatim="true">');
    expect(text).toContain("<quote>\nThe quick brown fox\n</quote>");
    expect(text).toContain("<comment>\nTypo: fox should be dog.\nSecond line of the body.\n</comment>");
    const p = checkPrompt([text]);
    expect(p.system).toBe(CHECK_SYSTEM);
    expect(p.user).toContain(text);
  });
  it("splits items into batches under the limit", () => {
    const items = Array.from({ length: 10 }, (_, i) => item(`i${i}`, 900));
    const max = CHECK_SYSTEM.length + 3000;
    const batches = batchCheckItems(items, max);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flatMap((b) => b.items.map((x) => x.id))).toEqual(items.map((x) => x.id));
    for (const b of batches) {
      const p = checkPrompt(b.texts);
      expect(p.system.length + p.user.length).toBeLessThanOrEqual(max);
    }
  });
  it("puts everything in one batch when it fits", () => {
    const items = Array.from({ length: 5 }, (_, i) => item(`i${i}`, 100));
    expect(batchCheckItems(items, 400_000)).toHaveLength(1);
  });
  it("shortens the context of an item too large for one request", () => {
    const lines = Array.from({ length: 200 }, (_, i) => `${i + 1}| ${"word ".repeat(10)}`);
    const big: CheckItem = { ...item("big", 0), context: "p.1\n" + lines.join("\n") };
    const max = CHECK_SYSTEM.length + 3000;
    const [b] = batchCheckItems([big], max);
    expect(b.texts[0].length).toBeLessThan(3000);
    expect(b.texts[0]).toContain("<context>\np.1\n");
  });
  it("shrinkContext keeps the header and the middle lines", () => {
    const ctx = ["p.4", "1| a", "2| b", "3| c", "4| d", "5| e"].join("\n");
    expect(shrinkContext(ctx, 100)).toBe(ctx);
    const s = shrinkContext(ctx, 16);
    expect(s.startsWith("p.4\n")).toBe(true);
    expect(s.length).toBeLessThanOrEqual(16);
    expect(s).toContain("3| c");
  });
  it("schema lists every verdict and requires every field", () => {
    const items = (CHECK_SCHEMA.properties as any).results.items;
    expect(items.properties.verdict.enum).toEqual([...VERDICTS]);
    expect(items.required).toEqual(["id", "verdict", "reason", "evidence"]);
    expect(items.additionalProperties).toBe(false);
    expect(CHECK_SCHEMA.additionalProperties).toBe(false);
  });
});

describe("parseCheckResults", () => {
  const ids = ["p3-c0", "p3-c1", "p7-c1"];
  it("accepts valid results in any order and returns them in id order", () => {
    const r = parseCheckResults(
      {
        results: [
          { id: "p7-c1", verdict: "removed", reason: "Gone.", evidence: "" },
          { id: "p3-c0", verdict: "addressed", reason: " Fixed. ", evidence: "lazy dog" },
          { id: "p3-c1", verdict: "partly", reason: "Half.", evidence: "x" },
        ],
      },
      ids,
    );
    expect(r.invalid).toBe(0);
    expect(r.missing).toBe(0);
    expect(r.results.map((x) => [x.id, x.verdict])).toEqual([
      ["p3-c0", "addressed"],
      ["p3-c1", "partly"],
      ["p7-c1", "removed"],
    ]);
    expect(r.results[0].reason).toBe("Fixed.");
  });
  it("fills missing ids with unclear and counts unknown ids, bad verdicts and duplicates", () => {
    const r = parseCheckResults(
      {
        results: [
          { id: "p3-c0", verdict: "Not addressed", reason: "Still there.", evidence: "fox" },
          { id: "p3-c0", verdict: "addressed", reason: "dup", evidence: "" },
          { id: "zzz", verdict: "addressed", reason: "", evidence: "" },
          { id: "p3-c1", verdict: "fixed", reason: "", evidence: "" },
          "junk",
        ],
      },
      ids,
    );
    expect(r.invalid).toBe(4);
    expect(r.missing).toBe(2);
    expect(r.results[0]).toEqual({ id: "p3-c0", verdict: "not_addressed", reason: "Still there.", evidence: "fox" });
    expect(r.results[1]).toEqual({ id: "p3-c1", verdict: "unclear", reason: "", evidence: "", missing: true });
    expect(r.results[2].missing).toBe(true);
  });
  it("accepts a bare array and tolerates missing reason/evidence", () => {
    const r = parseCheckResults([{ id: "p3-c0", verdict: "unclear" }], ["p3-c0"]);
    expect(r.results[0]).toEqual({ id: "p3-c0", verdict: "unclear", reason: "", evidence: "" });
  });
  it("treats garbage as all missing", () => {
    const r = parseCheckResults(null, ids);
    expect(r.missing).toBe(3);
    expect(r.results.every((x) => x.verdict === "unclear" && x.missing)).toBe(true);
    expect(parseCheckResults({ results: "no" }, ids).missing).toBe(3);
  });
});

describe("verdict line and insertion", () => {
  it("formats one line", () => {
    expect(verdictLine("Addressed", "  Fixed\n in the new\tversion. ")).toBe("**Addressed** — Fixed in the new version.");
    expect(verdictLine("Unclear", "")).toBe("**Unclear**");
  });

  const apply = (note: string, plan: { offset: number; insert: string } | null) => {
    expect(plan).not.toBeNull();
    return note.slice(0, plan!.offset) + plan!.insert + note.slice(plan!.offset);
  };

  it("inserts after the body of a comment, before the next quote", () => {
    const target = { quote: "The quick brown fox", body: "Typo: fox should be dog.\nSecond line of the body.", index: 0 };
    const out = apply(NOTE3, planVerdictInsertion(NOTE3, target, "**Addressed** — ok"));
    expect(out).toBe(NOTE3.replace("Second line of the body.\n", "Second line of the body.\n\n**Addressed** — ok\n"));
    // The structure stays intact: the verdict became part of that comment's body.
    const st = parseNote(out);
    expect(st.comments).toHaveLength(2);
    expect(st.comments[0].body).toBe("Typo: fox should be dog.\nSecond line of the body.\n\n**Addressed** — ok");
    expect(st.comments[1].quote.fence.content).toBe("jumps over\nthe lazy dog");
  });

  it("inserts after the quote block when the body is empty (last comment, trailing blank line)", () => {
    const target = { quote: "jumps over\nthe lazy dog", body: "", index: 1 };
    const out = apply(NOTE3, planVerdictInsertion(NOTE3, target, "**Removed**"));
    expect(out.endsWith("the lazy dog\n```\n\n**Removed**\n")).toBe(true);
    expect(parseNote(out).comments[1].body).toBe("**Removed**");
  });

  it("handles a note without a trailing newline", () => {
    const note = "line 1\n```\nabc\n```\n\nbody";
    const out = apply(note, planVerdictInsertion(note, { quote: "abc", body: "body", index: 0 }, "X"));
    expect(out).toBe("line 1\n```\nabc\n```\n\nbody\n\nX");
  });

  it("skips trailing blank lines of the body", () => {
    const note = "line 1\n```\nabc\n```\n\nbody\n\n\n\nline 2\n```\ndef\n```\n";
    const out = apply(note, planVerdictInsertion(note, { quote: "abc", body: "body", index: 0 }, "X"));
    expect(out).toBe("line 1\n```\nabc\n```\n\nbody\n\nX\n\n\n\nline 2\n```\ndef\n```\n");
  });

  it("re-locates the comment when the note changed around it", () => {
    const changed = "New text on top.\n\n" + NOTE3;
    const target = { quote: "jumps over\nthe lazy dog", body: "", index: 1 };
    const out = apply(changed, planVerdictInsertion(changed, target, "V"));
    expect(parseNote(out).comments[1].body).toBe("V");
    // Moved to another index (a comment was inserted before it): still found.
    const moved = "line 9\n```\nother\n```\n\n" + NOTE3;
    const out2 = apply(moved, planVerdictInsertion(moved, target, "V"));
    expect(parseNote(out2).comments[2].body).toBe("V");
  });

  it("prefers the same index when several comments match", () => {
    const block = "line 1\n```\nsame\n```\n\nsame body\n";
    const note = block + "\n" + block;
    const out = apply(note, planVerdictInsertion(note, { quote: "same", body: "same body", index: 1 }, "V"));
    const st = parseNote(out);
    expect(st.comments[0].body).toBe("same body");
    expect(st.comments[1].body).toBe("same body\n\nV");
  });

  it("returns null when the comment's body or quote changed", () => {
    expect(planVerdictInsertion(NOTE3, { quote: "The quick brown fox", body: "Edited body", index: 0 }, "V")).toBeNull();
    expect(planVerdictInsertion(NOTE3, { quote: "Other quote", body: "", index: 1 }, "V")).toBeNull();
    expect(planVerdictInsertion("", { quote: "x", body: "", index: 0 }, "V")).toBeNull();
  });

  it("works with CRLF line endings", () => {
    const note = "line 1\r\n```\r\nabc\r\n```\r\n\r\nbody\r\n";
    const out = apply(note, planVerdictInsertion(note, { quote: "abc", body: "body", index: 0 }, "X"));
    expect(out).toBe("line 1\r\n```\r\nabc\r\n```\r\n\r\nbody\n\nX\r\n");
  });
});

describe("isFatalAiErrorKind", () => {
  it("stops on cancel, auth and config errors only", () => {
    expect(["aborted", "auth", "config"].every(isFatalAiErrorKind)).toBe(true);
    expect(["http", "network", "badResponse", "refusal"].some(isFatalAiErrorKind)).toBe(false);
  });
});
