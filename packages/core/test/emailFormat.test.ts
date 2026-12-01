import { describe, expect, test } from "vitest";
import { emailCaseCounts, formatEmailReview } from "../src/email";
import {
  DEFAULT_EMAIL_FORMAT,
  emailFormatFromJson,
  emailFormatToJson,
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
    expect(JSON.parse(json)).toMatchObject({ kind: "pdf-reviewer/email-format", version: 2, format: { header: "Hi {reviewer},\n" } });
    expect(json.endsWith("}\n")).toBe(true);
    expect(emailFormatFromJson(json)).toEqual(f);
  });

  test("bare objects, old formats and missing templates are accepted", () => {
    expect(emailFormatFromJson('{"pageItem":"P {comment}"}')).toEqual({ ...DEFAULT_EMAIL_FORMAT, pageItem: "P {comment}" });
    expect(emailFormatFromJson('﻿{"format":{"quoteItem":"Q"}}').quoteNoLines).toBe("Q");
  });

  test("errors", () => {
    expect(() => emailFormatFromJson("nope")).toThrow("not JSON");
    expect(() => emailFormatFromJson("[1]")).toThrow("not a JSON object");
    expect(() => emailFormatFromJson('{"theme":"dark"}')).toThrow("no email format templates");
    expect(() => emailFormatFromJson('{"pageItem":3}')).toThrow('"pageItem" must be a string');
  });
});
