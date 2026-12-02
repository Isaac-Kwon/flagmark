import { describe, expect, test } from "vitest";
import { emailCaseCounts, formatEmailReview, renderEmail } from "../src/email";
import {
  DEFAULT_EMAIL_FORMAT,
  emailFormatFromJson,
  emailFormatToJson,
  hasLeadingNumbers,
  removeLeadingNumbers,
  EMAIL_PRESETS,
  EMAIL_TEMPLATE_KEYS,
  matchingPreset,
  normalizeEmailFormat,
  parseTemplate,
  renderTemplate,
  serializeTemplate,
  type EmailFormat,
} from "../src/emailFormat";

describe("renderTemplate", () => {
  test("fields, unknown names stay literal, escaped braces", () => {
    expect(renderTemplate("p. {page} {nope} {{x}}", { page: "3" })).toEqual(["p. 3 {nope} {x}"]);
  });

  test("optional parts vanish when a field inside is empty", () => {
    const tpl = "p. {page}[[, {lines}]][[: \"{quote}\"]]";
    expect(renderTemplate(tpl, { page: "3", lines: "l. 12", quote: "q" })).toEqual(['p. 3, l. 12: "q"']);
    expect(renderTemplate(tpl, { page: "3", lines: "", quote: "q" })).toEqual(['p. 3: "q"']);
    // A part without known fields is literal text.
    expect(renderTemplate("a [[b]] c", {})).toEqual(["a b c"]);
  });

  test("content lines that render empty are dropped, intentional blank lines kept", () => {
    expect(renderTemplate("{a}\n   {b}\n\n[[> {c}]]\nend", { a: "A", b: "", c: "" })).toEqual(["A", "", "end"]);
  });

  test("multi-line values get a hanging indent (blank lines stay empty)", () => {
    expect(renderTemplate("12. x: {c} <", { c: "one\ntwo\n\nthree" })).toEqual(["12. x: one", "       two", "", "       three <"]);
    expect(renderTemplate("\t{c}", { c: "a\nb" })).toEqual(["\ta", "\tb"]);
  });
});

describe("tokens", () => {
  test("parse: fields, optional fields with before/after, breaks, raw groups", () => {
    expect(parseTemplate('{n}. p. {page}[[, {lines}]]\n   {comment} [[{a}{b}]] {{x}}')).toEqual([
      { kind: "field", name: "n", before: "", after: "" },
      { kind: "text", text: ". p. " },
      { kind: "field", name: "page", before: "", after: "" },
      { kind: "field", name: "lines", before: ", ", after: "" },
      { kind: "break" },
      { kind: "text", text: "   " },
      { kind: "field", name: "comment", before: "", after: "" },
      { kind: "text", text: " [[{a}{b}]] {{x}}" },
    ]);
  });

  test("serialize(parse(t)) === t for every preset template and odd inputs", () => {
    const samples = [
      ...EMAIL_PRESETS.flatMap((p) => EMAIL_TEMPLATE_KEYS.map((k) => p.format[k])),
      "",
      "\n\n",
      "[[unclosed {page}",
      "{{page}} {page}}",
      "[[ (marked area, {area})]] [[{nope}]]",
    ];
    for (const t of samples) expect(serializeTemplate(parseTemplate(t)), JSON.stringify(t)).toBe(t);
  });

  test("serialize writes an optional part only when there is text around the field", () => {
    expect(serializeTemplate([{ kind: "field", name: "quote", before: '"', after: '"' }])).toBe('[["{quote}"]]');
    expect(serializeTemplate([{ kind: "field", name: "quote", before: "", after: "" }])).toBe("{quote}");
  });
});

describe("format", () => {
  test("normalize fills missing / invalid fields with the defaults", () => {
    expect(normalizeEmailFormat(null)).toEqual(DEFAULT_EMAIL_FORMAT);
    expect(normalizeEmailFormat({ pageItem: "P{page}\r\n{comment}", blankLineBetween: "no", header: 3 })).toEqual({
      ...DEFAULT_EMAIL_FORMAT,
      pageItem: "P{page}\n{comment}",
      marker: "none", // a stored format from before the marker numbers itself
    });
  });

  test("matchingPreset", () => {
    for (const p of EMAIL_PRESETS) expect(matchingPreset({ ...p.format })).toBe(p.id);
    expect(matchingPreset({ ...DEFAULT_EMAIL_FORMAT, footer: "Best" })).toBeNull();
  });

  const notes = new Map([
    [2, "Overall fine.\n\nline 4\n```\nthe con-\ntrol loop\n```\nShorten.\nAnd cite [3].\n\narea 70,5,95,20\n```\n```\nWhat is this?\n"],
  ]);
  const printedLines = () => ({ start: 40, end: 41 });

  test("presets render the same review differently", () => {
    const fmt = (id: string) => EMAIL_PRESETS.find((p) => p.id === id)!.format;
    expect(formatEmailReview(notes, { printedLines, format: fmt("reply") })).toBe(
      [
        "Page 2:",
        "Overall fine.",
        "",
        "Page 2, lines 40–41:",
        "> the control loop",
        "Shorten.",
        "And cite [3].",
        "",
        "Page 2 (marked area, top right):",
        "What is this?",
        "",
      ].join("\n"),
    );
    expect(formatEmailReview(notes, { printedLines, format: fmt("compact") })).toBe(
      [
        "- p2: Overall fine.",
        '- p2 L40-41 "the control loop": Shorten.',
        " ".repeat(32) + "And cite [3].",
        "- p2 (top right): What is this?",
        "",
      ].join("\n"),
    );
    expect(formatEmailReview(notes, { printedLines, format: fmt("korean") })).toContain("2. 2쪽 40–41행: “the control loop”\n   Shorten.");
  });

  test("header and footer with context fields", () => {
    const format: EmailFormat = {
      ...DEFAULT_EMAIL_FORMAT,
      header: "Dear authors,\n\nMy {count} comments on {file}:",
      footer: "Best,\n{reviewer} ({date})",
    };
    const out = formatEmailReview(notes, { format, context: { file: "paper.pdf", reviewer: "M. Kwon", date: "2026-12-01" } });
    expect(out.startsWith("Dear authors,\n\nMy 3 comments on paper.pdf:\n\n1. p. 2: Overall fine.\n")).toBe(true);
    expect(out.endsWith("\n\nBest,\nM. Kwon (2026-12-01)\n")).toBe(true);
  });
});

describe("cases", () => {
  const notes = new Map([
    [1, "Intro remark.\n\nline 3\n```\nwith lines\n```\nA.\n\nline 9\n```\nno lines here\n```\nB.\n\narea 0,0,20,20\n```\n```\nC.\n"],
  ]);
  // Printed numbers only for the first quote.
  const printedLines = (_p: number, _h: unknown, text: string) => (text === "with lines" ? { start: 30, end: 30 } : null);
  const format = {
    ...DEFAULT_EMAIL_FORMAT,
    quoteLines: "[L] {lines} {quote} / {comment}",
    quoteNoLines: "[Q] {quote} / {comment}",
    areaItem: "[A] {area} / {comment}",
    pageItem: "[P] {comment}",
    marker: "none" as const,
    blankLineBetween: false,
  };

  test("each comment uses the template of its case", () => {
    expect(formatEmailReview(notes, { printedLines, format })).toBe(
      "[P] Intro remark.\n[L] l. 30 with lines / A.\n[Q] no lines here / B.\n[A] top left / C.\n",
    );
    expect(emailCaseCounts(notes, { printedLines })).toEqual({ quoteLines: 1, quoteNoLines: 1, areaItem: 1, pageItem: 1 });
  });

  test("line numbers switched off: the quote case without lines", () => {
    expect(formatEmailReview(notes, { printedLines, format, showPrintedLines: false })).toContain("[Q] with lines / A.");
    expect(emailCaseCounts(notes, { printedLines, showPrintedLines: false }).quoteLines).toBe(0);
  });

  test("a format saved before the cases: its one quote template serves all quote / area cases", () => {
    const old = { quoteItem: "OLD {page}[[ {lines}]][[ {quote}]]", pageItem: "P", lineSingle: "L{start}" };
    const f = normalizeEmailFormat(old);
    expect([f.quoteLines, f.quoteNoLines, f.areaItem]).toEqual([old.quoteItem, old.quoteItem, old.quoteItem]);
    expect(formatEmailReview(notes, { printedLines, format: f })).toContain("OLD 1 L30 with lines");
  });
});

describe("JSON", () => {
  test("round trip, with kind and version", () => {
    const f: EmailFormat = { ...EMAIL_PRESETS[2].format, header: "Hi {reviewer},\n", footer: "Bye" };
    const json = emailFormatToJson(f);
    expect(JSON.parse(json)).toMatchObject({ kind: "pdf-reviewer/email-format", version: 4, format: { header: "Hi {reviewer},\n" } });
    expect(json.endsWith("}\n")).toBe(true);
    expect(emailFormatFromJson(json)).toEqual(f);
  });

  test("bare objects, old formats and missing templates are accepted", () => {
    expect(emailFormatFromJson('{"pageItem":"P {comment}"}')).toEqual({ ...DEFAULT_EMAIL_FORMAT, pageItem: "P {comment}", marker: "none" });
    expect(emailFormatFromJson('﻿{"format":{"quoteItem":"Q"}}').quoteNoLines).toBe("Q");
  });

  test("errors", () => {
    expect(() => emailFormatFromJson("nope")).toThrow("not JSON");
    expect(() => emailFormatFromJson("[1]")).toThrow("not a JSON object");
    expect(() => emailFormatFromJson('{"theme":"dark"}')).toThrow("no email format templates");
    expect(() => emailFormatFromJson('{"pageItem":3}')).toThrow('"pageItem" must be a string');
  });
});

describe("list marker", () => {
  const notes = new Map([[1, "Two\nlines.\n\nline 3\n```\nq\n```\nA comment\nthat wraps.\n"]]);
  const run = (marker: EmailFormat["marker"]) => formatEmailReview(notes, { format: { ...DEFAULT_EMAIL_FORMAT, marker } });

  test("marker in front of each comment, other lines indented by its width", () => {
    expect(run("number")).toBe('1. p. 1: Two\n         lines.\n\n2. p. 1: "q"\n   A comment\n   that wraps.\n');
    expect(run("paren")).toContain('2) p. 1: "q"\n   A comment');
    expect(run("dash")).toBe('- p. 1: Two\n        lines.\n\n- p. 1: "q"\n  A comment\n  that wraps.\n');
    expect(run("bullet")).toContain('• p. 1: "q"\n  A comment');
    expect(run("none")).toBe('p. 1: Two\n      lines.\n\np. 1: "q"\nA comment\nthat wraps.\n');
  });

  test("ten or more comments: wider marker, still aligned", () => {
    const many = new Map<number, string>(Array.from({ length: 10 }, (_, i) => [i + 1, `c${i + 1}\nmore`] as [number, string]));
    expect(formatEmailReview(many)).toContain("10. p. 10: c10\n           more\n");
  });

  test("an older format that numbers itself keeps its output; numbers can be removed at once", () => {
    const old = normalizeEmailFormat({
      quoteItem: '{n}. p. {page}[[, {lines}]][[: "{quote}"]]\n   {comment}',
      pageItem: "{n}. p. {page}: {comment}",
    });
    expect(old.marker).toBe("none");
    expect(hasLeadingNumbers(old)).toBe(true);
    expect(formatEmailReview(notes, { format: old })).toBe(run("number"));
    const stripped = removeLeadingNumbers(old);
    expect(hasLeadingNumbers(stripped)).toBe(false);
    expect(stripped.quoteNoLines).toBe('p. {page}[[, {lines}]][[: "{quote}"]]\n{comment}');
    expect(stripped.pageItem).toBe("p. {page}: {comment}");
    expect(formatEmailReview(notes, { format: { ...stripped, marker: "bullet" } })).toBe(run("bullet"));
    expect(formatEmailReview(notes, { format: stripped })).toBe(run("none"));
  });
});

describe("renderEmail blocks", () => {
  test("each block knows its part, line kind and the fields of its text; text is the same as formatEmailReview", () => {
    const notes = new Map([
      [1, "Page note.\n\nline 3\n```\none\n```\nA.\n\nline 4-5\n```\ntwo\n```\nB.\n"],
      [2, "area 0,0,10,10\n```\n```\nC.\n"],
    ]);
    const printedLines = (_p: number, h: { line?: { start: number; end: number } }) => (h.line ? { start: h.line.start + 10, end: h.line.end + 10 } : null);
    const format = { ...DEFAULT_EMAIL_FORMAT, header: "Dear {reviewer},", footer: "Bye" };
    const r = renderEmail(notes, { printedLines, format, context: { reviewer: "Ed" } });
    expect(r.text).toBe(formatEmailReview(notes, { printedLines, format, context: { reviewer: "Ed" } }));
    expect(r.blocks.map((b) => [b.kind, b.lineKind ?? ""])).toEqual([
      ["header", ""],
      ["pageItem", ""],
      ["quoteLines", "lineSingle"],
      ["quoteLines", "lineRange"],
      ["areaItem", ""],
      ["footer", ""],
    ]);
    expect(r.blocks[3].lines[0]).toEqual([
      { text: "3. ", field: "marker" },
      { text: "p. " },
      { text: "1", field: "page" },
      { text: ", " },
      { text: "ll. 14–15", field: "lines" },
      { text: ': "' },
      { text: "two", field: "quote" },
      { text: '"' },
    ]);
    expect(r.blocks[0].lines).toEqual([[{ text: "Dear " }, { text: "Ed", field: "reviewer" }, { text: "," }]]);
    expect(renderEmail(new Map()).blocks).toEqual([]);
  });
});

describe("groupByPage", () => {
  const notes = new Map<number, string>([
    [1, "Page comment.\n\nline 4\n```\nquoted text\n```\nComment.\n"],
    [2, "area 70,5,95,20\n```\n```\nWhat is this?\n"],
  ]);
  const preset = (id: string) => EMAIL_PRESETS.find((p) => p.id === id)!.format;

  test("default preset: heading per page, no {page} in comments, numbering runs on", () => {
    expect(formatEmailReview(notes, { groupByPage: true, lineNumbers: "app" })).toBe(
      [
        "Page 1",
        "",
        "1. Page comment.",
        "",
        '2. l. 4: "quoted text"',
        "   Comment.",
        "",
        "Page 2",
        "",
        "3. marked area (top right)",
        "   What is this?",
        "",
      ].join("\n"),
    );
  });

  test("compact preset: no blank lines except before page headings", () => {
    expect(formatEmailReview(notes, { groupByPage: true, lineNumbers: "app", format: preset("compact") })).toBe(
      ["p1:", "- Page comment.", '- L4 "quoted text": Comment.', "", "p2:", "- (top right): What is this?", ""].join("\n"),
    );
  });

  test("reply preset: the optional [[Page {page}:]] line drops out", () => {
    expect(formatEmailReview(notes, { groupByPage: true, lineNumbers: "app", format: preset("reply") })).toBe(
      [
        "Page 1",
        "",
        "Page comment.",
        "",
        "line 4:",
        "> quoted text",
        "Comment.",
        "",
        "Page 2",
        "",
        "(marked area, top right):",
        "What is this?",
        "",
      ].join("\n"),
    );
    const noLines = new Map<number, string>([[3, "line 3\n```\nsome text\n```\nHm.\n"]]);
    expect(formatEmailReview(noLines, { groupByPage: true, lineNumbers: "none", format: preset("reply") })).toBe(["Page 3", "", "> some text", "Hm.", ""].join("\n"));
    expect(formatEmailReview(noLines, { lineNumbers: "none", format: preset("reply") })).toBe(["Page 3:", "> some text", "Hm.", ""].join("\n"));
  });

  test("greeting and closing keep their gaps; heading uses {page}", () => {
    const format: EmailFormat = { ...DEFAULT_EMAIL_FORMAT, header: "Hi", footer: "Bye", pageHeading: "== {page} ==" };
    expect(formatEmailReview(new Map([[5, "Only.\n"]]), { groupByPage: true, format })).toBe(["Hi", "", "== 5 ==", "", "1. Only.", "", "Bye", ""].join("\n"));
  });

  test("ungrouped output is the same as with the old bare-{page} templates", () => {
    const old = {
      quoteLines: 'p. {page}, {lines}: "{quote}"\n{comment}',
      quoteNoLines: 'p. {page}: "{quote}"\n{comment}',
      areaItem: "p. {page}, marked area ({area})\n{comment}",
      pageItem: "p. {page}: {comment}",
      lineSingle: "l. {start}",
      lineRange: "ll. {start}–{end}",
      header: "",
      footer: "",
      marker: "number",
      blankLineBetween: true,
    };
    const migrated = normalizeEmailFormat(old);
    expect(migrated).toEqual(DEFAULT_EMAIL_FORMAT);
    const opts = { lineNumbers: "app" as const };
    expect(formatEmailReview(notes, { ...opts, format: migrated })).toBe(formatEmailReview(notes, opts));
    expect(formatEmailReview(notes, opts)).toBe(
      ["1. p. 1: Page comment.", "", '2. p. 1, l. 4: "quoted text"', "   Comment.", "", "3. p. 2, marked area (top right)", "   What is this?", ""].join("\n"),
    );
  });

  test("gapBefore flags", () => {
    const gaps = (o: Parameters<typeof renderEmail>[1]) => renderEmail(notes, o).blocks.map((b) => `${b.kind}:${b.gapBefore}`);
    expect(gaps({ groupByPage: true, lineNumbers: "app" })).toEqual([
      "pageHeading:false",
      "pageItem:true",
      "quoteLines:true",
      "pageHeading:true",
      "areaItem:true",
    ]);
    const compact = EMAIL_PRESETS.find((p) => p.id === "compact")!.format;
    expect(gaps({ groupByPage: true, lineNumbers: "app", format: compact })).toEqual([
      "pageHeading:false",
      "pageItem:false",
      "quoteLines:false",
      "pageHeading:true",
      "areaItem:false",
    ]);
    expect(gaps({ lineNumbers: "app", format: compact })).toEqual(["pageItem:false", "quoteLines:false", "areaItem:false"]);
    const framed: EmailFormat = { ...compact, header: "Hi", footer: "Bye" };
    expect(gaps({ lineNumbers: "app", format: framed })).toEqual(["header:false", "pageItem:true", "quoteLines:false", "areaItem:false", "footer:true"]);
  });

  test("page heading blocks carry the page, comments carry page and running number", () => {
    const blocks = renderEmail(notes, { groupByPage: true, lineNumbers: "app" }).blocks;
    expect(blocks.map((b) => [b.kind, b.page, b.n])).toEqual([
      ["pageHeading", 1, undefined],
      ["pageItem", 1, 1],
      ["quoteLines", 1, 2],
      ["pageHeading", 2, undefined],
      ["areaItem", 2, 3],
    ]);
  });
});

describe("old preset templates and pageHeading", () => {
  test("old preset comment templates are upgraded, per preset", () => {
    for (const p of EMAIL_PRESETS) {
      const old = { ...p.format } as Record<string, unknown>;
      // The old templates are the current ones with the optional part around {page} unwrapped.
      for (const k of ["quoteLines", "quoteNoLines", "areaItem", "pageItem"] as const) old[k] = (p.format[k] as string).replace(/\[\[([^\]]*\{page\}[^\]]*)\]\]/g, "$1");
      expect(old.pageItem, p.id).not.toBe(p.format.pageItem);
      expect(normalizeEmailFormat(old), p.id).toEqual(p.format);
    }
    expect(normalizeEmailFormat({ pageItem: "p. {page}: {comment}", quoteLines: 'p. {page}, {lines}: "{quote}"\n{comment}' })).toMatchObject({
      pageItem: DEFAULT_EMAIL_FORMAT.pageItem,
      quoteLines: DEFAULT_EMAIL_FORMAT.quoteLines,
      pageHeading: "Page {page}",
    });
    expect(normalizeEmailFormat({ pageItem: "Page {page}:\n{comment}" }).pageItem).toBe("[[Page {page}:]]\n{comment}");
    expect(normalizeEmailFormat({ pageItem: "p{page}: {comment}" }).pageItem).toBe("[[p{page}: ]]{comment}");
    expect(normalizeEmailFormat({ areaItem: "{page}쪽 (표시 영역: {area})\n{comment}" }).areaItem).toBe("[[{page}쪽 ]](표시 영역: {area})\n{comment}");
  });

  test("the legacy single quoteItem template is upgraded too", () => {
    const n = normalizeEmailFormat({ quoteItem: 'p. {page}: "{quote}"\n{comment}' });
    expect(n.quoteLines).toBe('[[p. {page}: ]]"{quote}"\n{comment}');
    expect(n.areaItem).toBe(n.quoteLines);
  });

  test("a custom template with bare {page} is left untouched", () => {
    const custom = { pageItem: "Page {page} -> {comment}", quoteLines: 'p.{page} {lines} "{quote}" {comment}' };
    expect(normalizeEmailFormat(custom)).toMatchObject(custom);
  });

  test("missing pageHeading takes the default, a given one is kept", () => {
    expect(normalizeEmailFormat({}).pageHeading).toBe("Page {page}");
    expect(normalizeEmailFormat({ pageHeading: "== {page} ==" }).pageHeading).toBe("== {page} ==");
    expect(normalizeEmailFormat({ pageHeading: 3 }).pageHeading).toBe("Page {page}");
  });

  test("pageHeading round-trips through JSON (version 4)", () => {
    const f: EmailFormat = { ...DEFAULT_EMAIL_FORMAT, pageHeading: "-- {page} --" };
    const json = emailFormatToJson(f);
    expect(JSON.parse(json).version).toBe(4);
    expect(JSON.parse(json).format.pageHeading).toBe("-- {page} --");
    expect(emailFormatFromJson(json)).toEqual(f);
    for (const p of EMAIL_PRESETS) expect(emailFormatFromJson(emailFormatToJson(p.format))).toEqual(p.format);
    expect(() => emailFormatFromJson('{"format":{"pageHeading":1}}')).toThrow(/pageHeading/);
  });
});

describe("overall comment (notes key 0)", () => {
  const format: EmailFormat = { ...DEFAULT_EMAIL_FORMAT, header: "Hi", footer: "Bye" };

  test("comes as written after the greeting, before the numbered comments, and is not counted", () => {
    const notes = new Map<number, string>([
      [0, "\nThe paper reads well.\n\n  Two general points:\n"],
      [5, "Only.\n"],
    ]);
    expect(formatEmailReview(notes, { format })).toBe(
      ["Hi", "", "The paper reads well.", "", "  Two general points:", "", "1. p. 5: Only.", "", "Bye", ""].join("\n"),
    );
    expect(emailCaseCounts(notes)).toEqual({ quoteLines: 0, quoteNoLines: 0, areaItem: 0, pageItem: 1 });
    const blocks = renderEmail(notes, { format }).blocks;
    expect(blocks.map((b) => `${b.kind}:${b.gapBefore}`)).toEqual(["header:false", "overall:true", "pageItem:true", "footer:true"]);
  });

  test("an email with only the overall comment", () => {
    expect(formatEmailReview(new Map([[0, "Fine as is."]]), { format })).toBe(["Hi", "", "Fine as is.", "", "Bye", ""].join("\n"));
    expect(formatEmailReview(new Map([[0, "  \n"]]), { format })).toBe("");
  });
});
