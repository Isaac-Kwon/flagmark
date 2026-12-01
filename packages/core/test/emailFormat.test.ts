import { describe, expect, test } from "vitest";
import { formatEmailReview } from "../src/email";
import {
  DEFAULT_EMAIL_FORMAT,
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
