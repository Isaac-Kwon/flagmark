import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { scanFences } from "../src/blocks";
import {
  appendHistory,
  authorsFromHistory,
  exportReview,
  formatLocalIsoMinute,
  isHistoryHeading,
  isRuleLine,
  matchPageMarker,
  normalizeNoteForExport,
  normalizeOverallLines,
  parseHistoryLine,
  parseReview,
} from "../src/format";
import type { ExportInput, HistoryEntry, PageNotes } from "../src/types";

const SHA = "a1b2c3d4" + "e".repeat(56);
const SHA2 = "ffff0000" + "1".repeat(56);
const KST = 540;

/** Build a Date from a local KST wall-clock time. */
function kst(s: string): Date {
  return new Date(s + "+09:00");
}

function notes(obj: Record<number, string>): PageNotes {
  return new Map(Object.entries(obj).map(([k, v]) => [Number(k), v]));
}

function exp(partial: Partial<ExportInput> & { notes: PageNotes }): ReturnType<typeof exportReview> {
  return exportReview({
    pdfFileName: "report.pdf",
    pdfSha256: SHA,
    history: [],
    exporter: "J. Doe",
    now: kst("2026-12-01T14:03"),
    tzOffsetMinutes: KST,
    ...partial,
  });
}

/** export(import(f)) as another person / later time. */
function reexport(f: string, exporter: string | null, now: Date, sha = SHA): string {
  const p = parseReview(f);
  const all = new Map(p.pages);
  if (p.overall) all.set(0, p.overall);
  return exportReview({
    pdfFileName: "report.pdf",
    pdfSha256: sha,
    notes: all,
    history: p.history,
    exporter,
    now,
    tzOffsetMinutes: KST,
  }).text;
}

const SPEC_P1 = [
  "line 12",
  "```",
  "어쩌구저쩌구",
  "```",
  "여기 표현이 어색함. 더 짧게.",
  "",
  "line 30-32",
  "```",
  "여러 줄에 걸친",
  "선택 텍스트",
  "```",
  "값이 틀림, ±1.1 LSB.",
].join("\n");

const SPEC_EXAMPLE = `# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1
---
[1p]
line 12
\`\`\`
어쩌구저쩌구
\`\`\`
여기 표현이 어색함. 더 짧게.

line 30-32
\`\`\`
여러 줄에 걸친
선택 텍스트
\`\`\`
값이 틀림, ±1.1 LSB.

---
[3p]
이 페이지 전체적으로 그림이 너무 작음.

---
## Export history
- 2026-12-01T14:03+09:00 · J. Doe · sha256:a1b2c3d4
- 2026-12-03T09:12+09:00 · M. Kwon · sha256:a1b2c3d4
`;

describe("formatLocalIsoMinute", () => {
  const d = new Date("2026-12-01T05:03:59.999Z");
  it("formats with offset, minute precision", () => {
    expect(formatLocalIsoMinute(d, 540)).toBe("2026-12-01T14:03+09:00");
    expect(formatLocalIsoMinute(d, 0)).toBe("2026-12-01T05:03+00:00");
    expect(formatLocalIsoMinute(d, -300)).toBe("2026-12-01T00:03-05:00");
    expect(formatLocalIsoMinute(d, -330)).toBe("2026-11-30T23:33-05:30");
    expect(formatLocalIsoMinute(d, 345)).toBe("2026-12-01T10:48+05:45");
  });
});

describe("history", () => {
  const base = { hash8: "a1b2c3d4", tzOffsetMinutes: KST };

  it("appends a canonical entry", () => {
    const h = appendHistory([], { ...base, name: "J. Doe", now: kst("2026-12-01T14:03") });
    expect(h).toEqual([{ time: "2026-12-01T14:03+09:00", name: "J. Doe", hash8: "a1b2c3d4" }]);
  });

  it("same person, hash and local date -> only time updated", () => {
    const h1 = appendHistory([], { ...base, name: "J. Doe", now: kst("2026-12-01T00:10") });
    const h2 = appendHistory(h1, { ...base, name: "J. Doe", now: kst("2026-12-01T23:50") });
    expect(h2).toHaveLength(1);
    expect(h2[0].time).toBe("2026-12-01T23:50+09:00");
    expect(h1[0].time).toBe("2026-12-01T00:10+09:00"); // input not mutated
  });

  it("next local day / other hash / other person / anonymous -> new entry", () => {
    const h1 = appendHistory([], { ...base, name: "J. Doe", now: kst("2026-12-01T23:50") });
    expect(appendHistory(h1, { ...base, name: "J. Doe", now: kst("2026-12-02T00:01") })).toHaveLength(2);
    expect(appendHistory(h1, { ...base, hash8: "ffff0000", name: "J. Doe", now: kst("2026-12-01T23:55") })).toHaveLength(2);
    expect(appendHistory(h1, { ...base, name: "M. Kwon", now: kst("2026-12-01T23:55") })).toHaveLength(2);
    expect(appendHistory(h1, { ...base, name: null, now: kst("2026-12-01T23:55") })).toHaveLength(2);
  });

  it("local date is judged in the exporter's offset (entry written in another zone)", () => {
    // Written 2026-12-01T20:00-05:00 = 2026-12-02T10:00+09:00 -> same KST date as 2026-12-02T15:00.
    const prev: HistoryEntry[] = [parseHistoryLine("- 2026-12-01T20:00-05:00 · A · sha256:a1b2c3d4")!];
    const h = appendHistory(prev, { ...base, name: "A", now: kst("2026-12-02T15:00") });
    expect(h).toHaveLength(1);
    expect(h[0].time).toBe("2026-12-02T15:00+09:00");
    expect(h[0].raw).toBeUndefined();
  });

  it("anonymous dedupes too; empty name is anonymous", () => {
    const h1 = appendHistory([], { ...base, name: "", now: kst("2026-12-01T10:00") });
    const h2 = appendHistory(h1, { ...base, name: null, now: kst("2026-12-01T11:00") });
    expect(h2).toEqual([{ time: "2026-12-01T11:00+09:00", name: null, hash8: "a1b2c3d4" }]);
  });

  it("parses history lines leniently", () => {
    expect(parseHistoryLine("- 2026-12-01T14:03+09:00 · (anonymous) · sha256:A1B2C3D4")).toMatchObject({
      name: null,
      hash8: "a1b2c3d4",
    });
    expect(parseHistoryLine("* 2026-12-01 ·  Kim · Lee  · sha256:a1b2c3d4e5  ")).toMatchObject({
      time: "2026-12-01",
      name: "Kim · Lee",
      hash8: "a1b2c3d4",
    });
    expect(parseHistoryLine("random text")).toBeNull();
    expect(parseHistoryLine("")).toBeNull();
  });

  it("authors: distinct, first-appearance order, no anonymous", () => {
    const h: HistoryEntry[] = [
      { time: "t", name: null, hash8: "x" },
      { time: "t", name: "B", hash8: "x" },
      { time: "t", name: "A", hash8: "x" },
      { time: "t", name: "B", hash8: "x" },
    ];
    expect(authorsFromHistory(h)).toEqual(["B", "A"]);
  });
});

describe("exportReview", () => {
  it("reproduces the §4.1 example byte for byte (A then B)", () => {
    const a = exp({ notes: notes({ 1: SPEC_P1, 3: "이 페이지 전체적으로 그림이 너무 작음." }) });
    const b = reexport(a.text, "M. Kwon", kst("2026-12-03T09:12"));
    expect(b).toBe(SPEC_EXAMPLE);
  });

  it("first export header and footer", () => {
    const r = exp({ notes: notes({ 2: "hi" }) });
    expect(r.text).toBe(
      "# review: report.pdf · J. Doe · sha256:a1b2c3d4 · lineAlgo:1\n---\n[2p]\nhi\n\n---\n## Export history\n" +
        "- 2026-12-01T14:03+09:00 · J. Doe · sha256:a1b2c3d4\n",
    );
    expect(r.history).toHaveLength(1);
  });

  it("anonymous: no author field, (anonymous) in history", () => {
    const r = exp({ notes: notes({}), exporter: null });
    expect(r.text).toBe(
      "# review: report.pdf · sha256:a1b2c3d4 · lineAlgo:1\n---\n## Export history\n" +
        "- 2026-12-01T14:03+09:00 · (anonymous) · sha256:a1b2c3d4\n",
    );
    expect(r.text.charCodeAt(0)).not.toBe(0xfeff);
    expect(r.text).not.toContain("\r");
  });

  it("omits blank pages, sorts ascending, trims blank lines around notes", () => {
    const r = exp({ notes: notes({ 10: "\n\n  ten  \n \n", 2: "two", 5: "  \n\t\n", 1: "" }) });
    expect(r.text).toContain("---\n[2p]\ntwo\n\n---\n[10p]\n  ten  \n\n---\n## Export history\n");
    expect(r.text).not.toContain("[5p]");
    expect(r.text).not.toContain("[1p]");
  });

  it("closes unclosed fences (backtick, tilde, long)", () => {
    expect(normalizeNoteForExport("line 1\n```\nabc\n\n")).toBe("line 1\n```\nabc\n```");
    expect(normalizeNoteForExport("~~~~\n```\nx")).toBe("~~~~\n```\nx\n~~~~");
    expect(normalizeNoteForExport("`````py\nx\n```")).toBe("`````py\nx\n```\n`````");
    const r = exp({ notes: notes({ 1: "```\n---\n[2p]", 2: "page two" }) });
    expect(parseReview(r.text).pages).toEqual(notes({ 1: "```\n---\n[2p]\n```", 2: "page two" }));
  });

  it("escapes --- followed by [Np] / ## Export history outside fences only", () => {
    expect(normalizeNoteForExport("a\n\n---\n[3p]\nb")).toBe("a\n\n---\n\n[3p]\nb");
    expect(normalizeNoteForExport("x\n\n---\n## Export history\n- y")).toBe("x\n\n---\n\n## Export history\n- y");
    expect(normalizeNoteForExport("```\n---\n[3p]\n```")).toBe("```\n---\n[3p]\n```");
    expect(normalizeNoteForExport("---\n[3p]x")).toBe("\n---\n[3p]x");
    const r = exp({ notes: notes({ 1: "a\n\n---\n[3p]\nb\n\n---\n## Export history", 3: "real" }) });
    const p = parseReview(r.text);
    expect([...p.pages.keys()]).toEqual([1, 3]);
    expect(p.pages.get(1)).toBe("a\n\n---\n\n[3p]\nb\n\n---\n\n## Export history");
    expect(p.history).toHaveLength(1);
  });

  it("a blank line follows [Np] when a setext underline would turn the marker into a heading", () => {
    const r = exp({
      notes: notes({ 1: "---\nfoo", 2: "===", 3: "Title\n---\ntext", 4: "a\n\n---", 5: "a\n```\n---\n```" }),
    });
    expect(r.text).toContain("[1p]\n\n---\nfoo\n\n---\n[2p]\n\n===\n\n---\n[3p]\n\nTitle\n---\ntext\n\n");
    expect(r.text).toContain("[4p]\na\n\n---\n\n---\n[5p]\na\n```\n---\n```\n\n");
    const headings = new MarkdownIt().parse(r.text, {}).filter((t) => t.type === "inline" && t.level === 1);
    expect(headings.map((t) => t.content)).not.toContain("[3p]\nTitle");
  });
});

describe("parseReview", () => {
  it("parses the spec example", () => {
    const p = parseReview(SPEC_EXAMPLE);
    expect(p.sha256).toBe("a1b2c3d4");
    expect(p.lineAlgo).toBe(1);
    expect(p.headerLines).toEqual(["# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1"]);
    expect(p.pages).toEqual(notes({ 1: SPEC_P1, 3: "이 페이지 전체적으로 그림이 너무 작음." }));
    expect(p.history.map((h) => h.name)).toEqual(["J. Doe", "M. Kwon"]);
    expect(p.history[1].raw).toBe("- 2026-12-03T09:12+09:00 · M. Kwon · sha256:a1b2c3d4");
  });

  it("concatenates duplicate pages in order, sorts, keeps big page numbers, CRLF + BOM", () => {
    const f = "﻿some header\r\nsha256:ABCDEF\r\n---\r\n[9p]\r\nnine\r\n---\r\n[2p]\r\nA\r\n\r\n---\r\n[2p]\r\n\r\nB\r\n---\r\n[999p]\r\nfar\r\n";
    const p = parseReview(f);
    expect([...p.pages.entries()]).toEqual([
      [2, "A\n\nB"],
      [9, "nine"],
      [999, "far"],
    ]);
    expect(p.sha256).toBe("abcdef");
    expect(p.lineAlgo).toBeNull();
    expect(p.history).toEqual([]);
  });

  it("boundaries inside fences are not boundaries; unclosed fence swallows the rest", () => {
    const p = parseReview("h\n---\n[1p]\n~~~\n---\n[2p]\n~~~\n---\n[3p]\nx");
    expect(p.pages).toEqual(notes({ 1: "~~~\n---\n[2p]\n~~~", 3: "x" }));
    const q = parseReview("h\n---\n[1p]\n```\n---\n[2p]\n---\n## Export history\n- a · b · sha256:12345678");
    expect([...q.pages.keys()]).toEqual([1]);
    expect(q.history).toEqual([]);
  });

  it("file without boundaries is all header; tolerant of trailing spaces on markers", () => {
    expect(parseReview("just text\nmore").pages.size).toBe(0);
    const p = parseReview("---  \n[4p] \nfour\n--- \n## Export history \n- t · n · sha256:00112233\n\njunk\n");
    expect(p.pages).toEqual(notes({ 4: "four" }));
    expect(p.history).toHaveLength(1);
    expect(p.headerLines).toEqual([]);
  });

  it("keeps hand-edited history lines verbatim, rewrites only the updated last one", () => {
    const f =
      "# review: x · sha256:a1b2c3d4 · lineAlgo:1\n---\n[1p]\nn\n\n---\n## Export history\n" +
      "*   2026-11-01T10:00+09:00 ·   Old  · sha256:A1B2C3D4   \n" +
      "- 2026-12-01T09:00+09:00 · J. Doe · sha256:a1b2c3d4\n";
    const out = reexport(f, "J. Doe", kst("2026-12-01T18:30"));
    expect(out).toBe(
      "# review: report.pdf · Old, J. Doe · sha256:a1b2c3d4 · lineAlgo:1\n---\n[1p]\nn\n\n---\n## Export history\n" +
        "*   2026-11-01T10:00+09:00 ·   Old  · sha256:A1B2C3D4   \n" +
        "- 2026-12-01T18:30+09:00 · J. Doe · sha256:a1b2c3d4\n",
    );
  });
});

// ---------------------------------------------------------------------------
// Round trip (§4.2 왕복 보장) + markdown-it structure (§11 C1-6)

const TRICKY: Record<number, string> = {
  1: SPEC_P1,
  2: "a\n\n---\n[3p]\nnot a boundary",
  3: "line 4\n```\nunclosed fence\n---\n[4p]",
  4: "text with ## Export history\n\n---\n## Export history\n- fake · entry · sha256:deadbeef",
  5: "line 7\n~~~~\n~~~\n```\n---\n[6p]\n~~~~\nafter tilde",
  6: "line 8\n`````\n````\n`````\nlonger fence",
  7: "한글 메모 漢字 かな   \n trailing spaces kept  ",
  8: "line 9-10\n```\n\n\nblank lines inside\n\n```\n\n\n\nbetween\n\n\n",
  9: "~~~\nunclosed tilde\n## Export history",
  12: "line 1 · area 1,2,3,4 · src a.tex:1-2\n```\nq\n```\n```latex\n\\x\n```\nc",
  40: "---\n[41p]\nstarts with rule",
};

function checkMarkdown(text: string, expectedPages: number[]) {
  const md = new MarkdownIt();
  const tokens = md.parse(text, {});
  const lines = text.split("\n");
  // Our own structure: boundaries and fences.
  const boundaries: number[] = [];
  const fenceOpens = new Set(scanFences(lines).map((f) => f.openLine));
  const inFence = new Set<number>();
  for (const f of scanFences(lines)) for (let k = f.openLine; k <= (f.closeLine ?? lines.length - 1); k++) inFence.add(k);
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!inFence.has(i) && isRuleLine(lines[i]) && (matchPageMarker(lines[i + 1]) !== null || isHistoryHeading(lines[i + 1])))
      boundaries.push(i);
  }
  expect(boundaries.length).toBe(expectedPages.length + 1);
  const at = (type: string, line: number) => tokens.some((t) => t.type === type && t.map?.[0] === line && t.level === 0);
  for (const b of boundaries) {
    expect(at("hr", b), `hr at line ${b + 1}`).toBe(true);
    const next = lines[b + 1];
    if (matchPageMarker(next) !== null) expect(at("paragraph_open", b + 1), `paragraph at ${b + 2}`).toBe(true);
    else expect(tokens.some((t) => t.type === "heading_open" && t.tag === "h2" && t.map?.[0] === b + 1)).toBe(true);
  }
  // Every fence we see (incl. quotes) is a markdown-it code fence at the same line, and vice versa.
  const mdFences = tokens.filter((t) => t.type === "fence").map((t) => t.map![0]);
  expect(new Set(mdFences)).toEqual(fenceOpens);
  // No heading may swallow a boundary or page marker line.
  for (const t of tokens) {
    if (t.type !== "heading_open") continue;
    const [s, e] = t.map!;
    for (const b of boundaries) {
      expect(b >= s && b < e && !isHistoryHeading(lines[b]), `heading covers boundary ${b + 1}`).toBe(false);
      expect(b + 1 >= s && b + 1 < e && matchPageMarker(lines[b + 1]) !== null).toBe(false);
    }
  }
}

function assertRoundTrip(f: string, other: string, later: Date) {
  // Same person, same day: identical except the last history time.
  const same = reexport(f, "J. Doe", kst("2026-12-01T22:22"));
  const fl = f.split("\n");
  const sl = same.split("\n");
  expect(sl.length).toBe(fl.length);
  expect(sl.slice(0, -2)).toEqual(fl.slice(0, -2));
  expect(sl[sl.length - 2]).toBe("- 2026-12-01T22:22+09:00 · J. Doe · sha256:a1b2c3d4");
  // Another person: header author list + one more history line, nothing else.
  const b = reexport(f, other, later);
  const bl = b.split("\n");
  expect(bl.length).toBe(fl.length + 1);
  expect(bl[0]).toBe(`# review: report.pdf · J. Doe, ${other} · sha256:a1b2c3d4 · lineAlgo:1`);
  expect(bl.slice(1, -2)).toEqual(fl.slice(1, -1));
  expect(bl[bl.length - 1]).toBe("");
  expect(bl[bl.length - 2]).toBe(`- ${formatLocalIsoMinute(later, KST)} · ${other} · sha256:a1b2c3d4`);
}

describe("round trip and markdown structure", () => {
  it("tricky notes", () => {
    const f = exp({ notes: notes(TRICKY) }).text;
    const pages = Object.keys(TRICKY).map(Number);
    const parsed = parseReview(f);
    expect([...parsed.pages.keys()]).toEqual(pages);
    for (const p of pages) expect(normalizeNoteForExport(parsed.pages.get(p)!)).toBe(normalizeNoteForExport(TRICKY[p]));
    assertRoundTrip(f, "M. Kwon", kst("2026-12-05T08:00"));
    checkMarkdown(f, pages);
    // h2s: the "## Export history" text the user wrote in page 4 (ATX, intended) and the real footer heading.
    const h2 = new MarkdownIt().parse(f, {}).filter((t) => t.type === "heading_open" && t.tag === "h2");
    expect(h2.map((t) => f.split("\n")[t.map![0]])).toEqual(["## Export history", "## Export history"]);
    expect(h2[1].map![0]).toBe(f.split("\n").length - 3);
    // Quotes render as <pre><code>.
    const html = new MarkdownIt().render(f);
    expect(html).toContain("<pre><code>어쩌구저쩌구\n</code></pre>");
    expect((html.match(/<hr>/g) ?? []).length).toBeGreaterThanOrEqual(pages.length + 1);
  });

  it("A exports, B imports, edits and exports; A edits again later", () => {
    const a = exp({ notes: notes({ 1: "first" }) }).text;
    const pb = parseReview(a);
    pb.pages.set(2, "B's note");
    const b = exportReview({
      pdfFileName: "report.pdf",
      pdfSha256: SHA,
      notes: pb.pages,
      history: pb.history,
      exporter: "M. Kwon",
      now: kst("2026-12-02T10:00"),
      tzOffsetMinutes: KST,
    }).text;
    expect(b.split("\n")[0]).toBe("# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1");
    const c = reexport(b, "J. Doe", kst("2026-12-03T10:00"), SHA2);
    expect(c.split("\n")[0]).toBe("# review: report.pdf · J. Doe, M. Kwon · sha256:ffff0000 · lineAlgo:1");
    expect(parseReview(c).history.map((h) => `${h.name}/${h.hash8}`)).toEqual([
      "J. Doe/a1b2c3d4",
      "M. Kwon/a1b2c3d4",
      "J. Doe/ffff0000",
    ]);
    // Saving several times the same day keeps one line.
    let d = c;
    for (const t of ["11:00", "12:00", "23:59"]) d = reexport(d, "J. Doe", kst(`2026-12-03T${t}`), SHA2);
    expect(parseReview(d).history).toHaveLength(3);
    expect(d.trimEnd().split("\n").pop()).toBe("- 2026-12-03T23:59+09:00 · J. Doe · sha256:ffff0000");
  });

  it("fuzz: random notes from tricky lines", () => {
    const vocab = [
      "",
      "   ",
      "---",
      "---",
      "[3p]",
      "[12p]",
      "## Export history",
      "```",
      "```",
      "````",
      "``` python",
      "~~~",
      "~~~~",
      // Not included: an indented fence ("   ```") right after a list item. CommonMark puts that fence inside the
      // list item, which our container-unaware scanner does not model (known limitation, like HTML blocks).
      " ~~~",
      "line 5",
      "line 6-7 · area 1,2,3,4",
      "plain text",
      "trailing  ",
      "가나다 漢字",
      "- list",
      "===",
      "    indented",
      "* 2026 · x · sha256:12345678",
    ];
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let iter = 0; iter < 1500; iter++) {
      const obj: Record<number, string> = {};
      const nPages = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < nPages; k++) {
        const page = 1 + Math.floor(rnd() * 20);
        const n = Math.floor(rnd() * 10);
        const ls: string[] = [];
        for (let j = 0; j < n; j++) ls.push(vocab[Math.floor(rnd() * vocab.length)]);
        obj[page] = ls.join("\n");
      }
      const f = exp({ notes: notes(obj) }).text;
      const expectedPages = Object.entries(obj)
        .filter(([, v]) => v.trim() !== "")
        .map(([k]) => Number(k))
        .sort((x, y) => x - y);
      const parsed = parseReview(f);
      expect([...parsed.pages.keys()]).toEqual(expectedPages);
      for (const p of expectedPages) {
        expect(normalizeNoteForExport(parsed.pages.get(p)!)).toBe(normalizeNoteForExport(obj[p]));
      }
      expect(parsed.history).toHaveLength(1);
      assertRoundTrip(f, "권민", kst("2026-12-09T09:09"));
      checkMarkdown(f, expectedPages);
    }
  });
});
