import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { computePageLines, extractQuote, pageLineTexts } from "../src/lines";
import {
  applyRematch,
  matchText,
  normalizeForMatch,
  rematchNotes,
  rewriteHeadLine,
  SubstringMatcher,
  suggestedChoices,
} from "../src/rematch";
import type { PageNotes } from "../src/types";
import { findSelection, loadPdfPages, REPO_ROOT } from "./helpers/pdf";

const fence = (text: string) => "```\n" + text + "\n```";
const quote = (head: string, text: string, body = "") => `${head}\n${fence(text)}${body ? "\n" + body : ""}`;

describe("normalizeForMatch", () => {
  test("NFC, whitespace collapse, line breaks as spaces", () => {
    expect(normalizeForMatch("  한  글\n\n 문장\t끝 ")).toBe("한 글 문장 끝");
  });
});

describe("matchText / SubstringMatcher", () => {
  const hay = "alpha beta gamma delta. the quick brown fox. epsilon zeta. the quick brown cat.";

  test("exact unique", () => {
    expect(matchText("gamma delta", hay)).toEqual({
      kind: "exact",
      span: { at: hay.indexOf("gamma delta"), length: 11, needleOffset: 0 },
    });
  });

  test("short exact needles are fine", () => {
    expect(matchText("fox", hay).kind).toBe("exact");
    expect(matchText("zzz", hay)).toEqual({ kind: "none", candidates: [] });
  });

  test("whole needle repeated -> ambiguous with all occurrences", () => {
    const r = matchText("the quick brown", hay);
    expect(r.kind).toBe("ambiguous");
    if (r.kind === "ambiguous") expect(r.candidates.map((c) => c.at)).toEqual([hay.indexOf("the quick"), hay.lastIndexOf("the quick")]);
  });

  test("longest unique substring >= 12", () => {
    // "the quick brown " repeats, "quick brown fox." is unique
    const r = matchText("XX the quick brown fox. omega", hay);
    expect(r.kind).toBe("substring");
    if (r.kind === "substring") {
      // " the quick brown " repeats; the longest unique piece is " the quick brown fox. "
      expect(r.span.needleOffset).toBe(2);
      expect(hay.slice(r.span.at, r.span.at + r.span.length)).toBe(" the quick brown fox. ");
    }
  });

  test("below 12 chars no substring match; candidates from the longest repeated substring", () => {
    expect(matchText("YYY gamma YYY", hay)).toEqual({ kind: "none", candidates: [] });
    const r = matchText("ZZ the quick brown QQ", hay);
    expect(r.kind).toBe("none");
    if (r.kind === "none") {
      expect(r.candidates.map((c) => c.at)).toEqual([hay.indexOf(" the quick"), hay.lastIndexOf(" the quick")]);
      expect(r.candidates[0].length).toBe(" the quick brown ".length);
      expect(r.candidates[0].needleOffset).toBe(2);
    }
  });

  test("overlapping occurrences count as several", () => {
    expect(matchText("aaaa", "xaaaaay").kind).toBe("ambiguous");
  });

  test("longestUnique prefers the longest, then the earliest needle position", () => {
    const m = new SubstringMatcher("0123456789abcdefghij|ABCDEFGHIJKLMNOPQRST", 12);
    m.prepare(["0123456789abcdefXXABCDEFGHIJKLMNOP"]);
    // equal lengths (16): earliest needle position wins
    expect(m.longestUnique("0123456789abcdefXXABCDEFGHIJKLMNOP")).toEqual({ at: 0, length: 16, needleOffset: 0 });
    expect(m.longestUnique("0123456789abcdefXXABCDEFGHIJKLMNOPQ")).toEqual({ at: 21, length: 17, needleOffset: 18 });
    expect(m.longestUnique("0123456789abXXABCDEFGHIJKL")).toEqual({ at: 0, length: 12, needleOffset: 0 });
  });

  test("Korean text", () => {
    const h = normalizeForMatch("측정 결과는 모든 코너 조건에서 사양을 만족하였다. 이후 절에서는 수식을 정리한다.");
    const r = matchText(normalizeForMatch("측정 결과는 모든 코너 조건에서 사양을 만족하지 않았다."), h);
    expect(r.kind).toBe("substring");
    if (r.kind === "substring") expect(r.span.needleOffset).toBe(0);
  });
});

describe("rewriteHeadLine", () => {
  test("replaces only the line field", () => {
    expect(rewriteHeadLine("line 12 · src ch1.tex:40-42", { start: 3, end: 5 })).toBe("line 3-5 · src ch1.tex:40-42");
    expect(rewriteHeadLine("line 12-13 · area 1,2,3,4", { start: 7, end: 7 })).toBe("line 7 · area 1,2,3,4");
    expect(rewriteHeadLine("area 1,2,3,4", { start: 7, end: 8 })).toBe("line 7-8 · area 1,2,3,4");
  });
});

describe("rematchNotes (synthetic)", () => {
  const newPdf = [
    ["Title of the paper", "A new first line was inserted here.", "We measured the offset carefully", "on twenty chips."],
    ["Another page.", "The comparator uses a dynamic latch.", "Repeated phrase here.", "Repeated phrase here."],
    ["Conclusion: the loop converges quickly and the power is small."],
  ];
  const notes: PageNotes = new Map([
    [
      1,
      [
        "Page comment stays.",
        "",
        quote("line 1", "Title of the paper", "unchanged comment"),
        "",
        quote("line 2-3 · src paper.tex:10", "We measured the offset carefully\non twenty chips.", "moved within page"),
        "",
        quote("line 4", "The comparator uses a dynamic latch.", "moved to page 2"),
        "",
      ].join("\n"),
    ],
    [
      2,
      [
        quote("line 1", "Repeated phrase here.", "ambiguous"),
        "",
        quote("line 2", "This sentence was deleted.", "gone"),
        "",
        quote("line 3", "Conclusion: the loop converges slowly and the power is small.", "substring"),
      ].join("\n"),
    ],
  ]);

  const items = rematchNotes(notes, newPdf);

  test("classification", () => {
    expect(items.map((i) => [i.page, i.index, i.status, i.matchKind])).toEqual([
      [1, 0, "unchanged", "exact"],
      [1, 1, "moved", "exact"],
      [1, 2, "moved", "exact"],
      [2, 0, "ambiguous", null],
      [2, 1, "notFound", null],
      [2, 2, "moved", "substring"],
    ]);
    expect(items[0].location).toEqual({ page: 1, lines: { start: 1, end: 1 } });
    expect(items[1].location).toEqual({ page: 1, lines: { start: 3, end: 4 } });
    expect(items[1].hasSrc).toBe(true);
    expect(items[1].oldLines).toEqual({ start: 2, end: 3 });
    expect(items[2].location).toEqual({ page: 2, lines: { start: 2, end: 2 } });
    expect(items[3].candidates).toEqual([
      { page: 2, lines: { start: 3, end: 3 } },
      { page: 2, lines: { start: 4, end: 4 } },
    ]);
    expect(items[4].candidates).toEqual([]);
    expect(items[5].location).toEqual({ page: 3, lines: { start: 1, end: 1 } });
  });

  test("apply all suggestions", () => {
    const out = applyRematch(notes, suggestedChoices(items));
    expect(out.get(1)).toBe(
      [
        "Page comment stays.",
        "",
        quote("line 1", "Title of the paper", "unchanged comment"),
        "",
        quote("line 3-4 · src paper.tex:10", "We measured the offset carefully\non twenty chips.", "moved within page"),
      ].join("\n"),
    );
    expect(out.get(2)).toBe(
      [
        quote("line 1", "Repeated phrase here.", "ambiguous"),
        "",
        quote("line 2", "This sentence was deleted.", "gone"),
        "",
        // inserted after the existing "line 2" (ascending, after equal ones); "line 3" has moved on to p3
        quote("line 2", "The comparator uses a dynamic latch.", "moved to page 2"),
      ].join("\n"),
    );
    expect(out.get(3)).toBe(quote("line 1", "Conclusion: the loop converges slowly and the power is small.", "substring"));
    expect([...out.keys()]).toEqual([1, 2, 3]);
  });

  test("untouched pages stay byte-identical; empty source pages are removed; unknown choices ignored", () => {
    const n: PageNotes = new Map([
      [1, quote("line 1", "only quote", "c") + "\n"],
      [2, "keep me\r\nas is"],
      [3, "  \n"],
    ]);
    const out = applyRematch(n, [
      { page: 1, index: 0, to: { page: 4, lines: { start: 2, end: 2 } } },
      { page: 1, index: 5, to: { page: 4, lines: { start: 1, end: 1 } } },
      { page: 9, index: 0, to: { page: 4, lines: { start: 1, end: 1 } } },
    ]);
    expect(out.has(1)).toBe(false);
    expect(out.get(2)).toBe("keep me\r\nas is");
    expect(out.get(3)).toBe("  \n");
    expect(out.get(4)).toBe(quote("line 2", "only quote", "c"));
  });

  test("insertion keeps ascending line order and blank-line separation; latex fence moves along", () => {
    const n: PageNotes = new Map([
      [1, `${quote("line 5", "moving text")}\n\`\`\`latex\n\\emph{moving}\n\`\`\`\nmy comment\n`],
      [2, `page note\n${quote("line 2", "a", "first")}\n${quote("line 9", "b", "last")}`],
    ]);
    const out = applyRematch(n, [{ page: 1, index: 0, to: { page: 2, lines: { start: 4, end: 4 } } }]);
    expect(out.has(1)).toBe(false);
    expect(out.get(2)).toBe(
      [
        "page note",
        quote("line 2", "a", "first"),
        "",
        `${quote("line 4", "moving text")}\n\`\`\`latex\n\\emph{moving}\n\`\`\`\nmy comment`,
        "",
        quote("line 9", "b", "last"),
      ].join("\n"),
    );
    // Moving to the top of a page that has only a page comment.
    const out2 = applyRematch(n, [{ page: 2, index: 1, to: { page: 3, lines: { start: 1, end: 1 } } }]);
    expect(out2.get(3)).toBe(quote("line 1", "b", "last"));
    expect(out2.get(2)).toBe(`page note\n${quote("line 2", "a", "first")}`);
  });

  test("quotes with empty text stay notFound", () => {
    const r = rematchNotes(new Map([[1, quote("area 1,2,3,4", "")]]), newPdf);
    expect(r).toHaveLength(1);
    expect(r[0].status).toBe("notFound");
  });
});

// ---------------------------------------------------------------------------
// Fixture: ko-xelatex.pdf review re-matched against ko-xelatex-rev.pdf (§11 C3)

const OLD = path.join(REPO_ROOT, "fixtures", "ko-xelatex.pdf");
const NEW = path.join(REPO_ROOT, "fixtures", "ko-xelatex-rev.pdf");
const haveFixtures = fs.existsSync(OLD) && fs.existsSync(NEW);

describe.skipIf(!haveFixtures)("rematch fixture ko-xelatex -> ko-xelatex-rev", () => {
  const targets: { page: number; text: string; want: string; to?: { page: number; start: number } }[] = [
    { page: 1, text: "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.", want: "unchanged" },
    { page: 1, text: "측정 결과는 모든 코너 조건에서 사양을 만족하였다.", want: "moved", to: { page: 1, start: 9 } },
    { page: 2, text: "양자화 잡음의 전력은 해상도에 따라 줄어들며", want: "moved", to: { page: 2, start: 5 } },
    {
      page: 3,
      text: "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.",
      want: "moved",
      to: { page: 5, start: 2 },
    },
    { page: 4, text: "비교기", want: "ambiguous" },
    { page: 4, text: "위 구조는 면적이 작아 다중 채널 배열에 적합하다.", want: "notFound" },
  ];

  test("classify, apply suggestions", async () => {
    const oldPages = await loadPdfPages(OLD);
    const newPages = await loadPdfPages(NEW);

    // Build the old review the way the app does (§4.5): selection -> extractQuote -> head + fence.
    const notes: PageNotes = new Map();
    for (const t of targets) {
      const p = oldPages[t.page - 1];
      const sel = findSelection(p.items, t.text)!;
      expect(sel).not.toBeNull();
      const q = extractQuote(p.items, computePageLines(p.items, p.viewport), sel.start, sel.end);
      const head = q.lines.end > q.lines.start ? `line ${q.lines.start}-${q.lines.end}` : `line ${q.lines.start}`;
      const prev = notes.get(t.page);
      notes.set(t.page, (prev ? prev + "\n" : "") + quote(head, q.text, `comment on ${t.want}`) + "\n");
    }
    notes.set(3, "Page comment on p3.\n\n" + notes.get(3));

    const newTexts = newPages.map((p) => pageLineTexts(computePageLines(p.items, p.viewport)));
    const items = rematchNotes(notes, newTexts);
    expect(items.map((i) => i.status)).toEqual(targets.map((t) => t.want));
    items.forEach((it, k) => {
      const to = targets[k].to;
      if (to) expect(it.location && [it.location.page, it.location.lines.start]).toEqual([to.page, to.start]);
    });
    expect(items[4].candidates.length).toBeGreaterThan(1);

    const out = applyRematch(notes, suggestedChoices(items));
    expect(out.get(1)).toContain("line 9\n```\n측정 결과는 모든 코너 조건에서 사양을 만족하였다.\n```\ncomment on moved");
    expect(out.get(2)).toMatch(/^line 5\n```\n양자화 잡음의 전력은/);
    expect(out.get(3)).toBe("Page comment on p3.");
    // Only the head's line field changes; the quote text is kept as written.
    expect(out.get(5)).toMatch(/^line 2-3\n```\n온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다\.\n```\n/);
    expect(out.get(4)).toBe(notes.get(4)); // ambiguous + notFound stay where they were

    // Re-matching the result against the same PDF: every moved quote is now unchanged.
    const again = rematchNotes(out, newTexts);
    expect(again.filter((i) => i.status === "moved")).toEqual([]);
  });
});
