// User-defined format of the email version (email.ts). A format is a set of small text templates; the app's GUI
// builder edits the same templates as tokens (parseTemplate / serializeTemplate), so the two views stay in sync.
//
// Every comment falls into exactly one CASE, and each case has its own template:
//   quoteLines    a quote, and the PDF's printed line numbers were found for it (and are switched on)
//   quoteNoLines  a quote without printed line numbers
//   areaItem      no quote: a marked area of a page without text
//   pageItem      no quote: a page comment (text before the first quote of a page)
// ("No quote, with line numbers" cannot happen: line numbers are found through the quote.)
//
// Template syntax:
//   {name}          a field, e.g. {page}, {quote}, {comment} (see EMAIL_FIELDS); unknown names stay literal
//   [[ ... ]]       optional part (within one line, no "]]" inside): dropped when a field inside is empty, e.g. "[[: {comment}]]"
//   {{  }}          literal braces
// A template line that renders to nothing but whitespace is dropped (an intentionally blank template line is kept).
// A multi-line value (a comment) continues on the next lines with a hanging indent: as many spaces as the text in
// front of the field on its line.

export type EmailCase = "quoteLines" | "quoteNoLines" | "areaItem" | "pageItem";
export const EMAIL_CASES: readonly EmailCase[] = ["quoteLines", "quoteNoLines", "areaItem", "pageItem"];

export interface EmailFormat {
  /** Comment with a quote and printed line numbers. */
  quoteLines: string;
  /** Comment with a quote, no printed line numbers. */
  quoteNoLines: string;
  /** Comment on a marked area without text (no quote). */
  areaItem: string;
  /** Page comment (no quote). */
  pageItem: string;
  /** `{lines}` for one printed line. */
  lineSingle: string;
  /** `{lines}` for a range of printed lines. */
  lineRange: string;
  /** Text before the comments (greeting); "" = none. */
  header: string;
  /** Text after the comments (closing); "" = none. */
  footer: string;
  /** Blank line between comments. */
  blankLineBetween: boolean;
}

export type EmailTemplateKey = EmailCase | "lineSingle" | "lineRange" | "header" | "footer";
export const EMAIL_TEMPLATE_KEYS: readonly EmailTemplateKey[] = [...EMAIL_CASES, "lineSingle", "lineRange", "header", "footer"];

/** Fields that have a value in each template (the builder's palette). Others render empty there. */
export const EMAIL_FIELDS: Record<EmailTemplateKey, readonly string[]> = {
  quoteLines: ["n", "page", "lines", "quote", "comment", "start", "end"],
  quoteNoLines: ["n", "page", "quote", "comment"],
  areaItem: ["n", "page", "area", "comment"],
  pageItem: ["n", "page", "comment"],
  lineSingle: ["start"],
  lineRange: ["start", "end"],
  header: ["file", "reviewer", "date", "count"],
  footer: ["file", "reviewer", "date", "count"],
};
export const ALL_EMAIL_FIELDS: readonly string[] = ["n", "page", "lines", "start", "end", "quote", "comment", "area", "file", "reviewer", "date", "count"];

export const DEFAULT_EMAIL_FORMAT: EmailFormat = {
  quoteLines: '{n}. p. {page}, {lines}: "{quote}"\n   {comment}',
  quoteNoLines: '{n}. p. {page}: "{quote}"\n   {comment}',
  areaItem: "{n}. p. {page}, marked area ({area})\n   {comment}",
  pageItem: "{n}. p. {page}: {comment}",
  lineSingle: "l. {start}",
  lineRange: "ll. {start}–{end}",
  header: "",
  footer: "",
  blankLineBetween: true,
};

export interface EmailPreset {
  id: "numbered" | "reply" | "compact" | "korean";
  format: EmailFormat;
}

export const EMAIL_PRESETS: readonly EmailPreset[] = [
  { id: "numbered", format: DEFAULT_EMAIL_FORMAT },
  {
    id: "reply",
    format: {
      quoteLines: "Page {page}, {lines}:\n> {quote}\n{comment}",
      quoteNoLines: "Page {page}:\n> {quote}\n{comment}",
      areaItem: "Page {page} (marked area, {area}):\n{comment}",
      pageItem: "Page {page}:\n{comment}",
      lineSingle: "line {start}",
      lineRange: "lines {start}–{end}",
      header: "",
      footer: "",
      blankLineBetween: true,
    },
  },
  {
    id: "compact",
    format: {
      quoteLines: '- p{page} {lines} "{quote}"[[: {comment}]]',
      quoteNoLines: '- p{page} "{quote}"[[: {comment}]]',
      areaItem: "- p{page} ({area})[[: {comment}]]",
      pageItem: "- p{page}: {comment}",
      lineSingle: "L{start}",
      lineRange: "L{start}-{end}",
      header: "",
      footer: "",
      blankLineBetween: false,
    },
  },
  {
    id: "korean",
    format: {
      quoteLines: "{n}. {page}쪽 {lines}: “{quote}”\n   {comment}",
      quoteNoLines: "{n}. {page}쪽: “{quote}”\n   {comment}",
      areaItem: "{n}. {page}쪽 (표시 영역: {area})\n   {comment}",
      pageItem: "{n}. {page}쪽: {comment}",
      lineSingle: "{start}행",
      lineRange: "{start}–{end}행",
      header: "",
      footer: "",
      blankLineBetween: true,
    },
  },
];

/** The preset equal to `f`, or null (custom). */
export function matchingPreset(f: EmailFormat): EmailPreset["id"] | null {
  for (const p of EMAIL_PRESETS) {
    if (EMAIL_TEMPLATE_KEYS.every((k) => p.format[k] === f[k]) && p.format.blankLineBetween === f.blankLineBetween) return p.id;
  }
  return null;
}

/**
 * A stored format (settings JSON): missing or invalid fields fall back to the default. A format saved before the
 * cases existed has one `quoteItem` template for every comment with a quote or area; it becomes the template of
 * all three of those cases (its optional parts keep it working for each).
 */
export function normalizeEmailFormat(raw: unknown): EmailFormat {
  const d = DEFAULT_EMAIL_FORMAT;
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const s = (k: string): string | undefined => (typeof o[k] === "string" ? (o[k] as string).replace(/\r\n?/g, "\n") : undefined);
  const legacy = s("quoteItem");
  return {
    quoteLines: s("quoteLines") ?? legacy ?? d.quoteLines,
    quoteNoLines: s("quoteNoLines") ?? legacy ?? d.quoteNoLines,
    areaItem: s("areaItem") ?? legacy ?? d.areaItem,
    pageItem: s("pageItem") ?? d.pageItem,
    lineSingle: s("lineSingle") ?? d.lineSingle,
    lineRange: s("lineRange") ?? d.lineRange,
    header: s("header") ?? d.header,
    footer: s("footer") ?? d.footer,
    blankLineBetween: typeof o.blankLineBetween === "boolean" ? o.blankLineBetween : d.blankLineBetween,
  };
}


// ---------------------------------------------------------------------------
// Rendering

const FIELD_RE = /\{([a-z]+)\}/g;
const GROUP_RE = /\[\[(.*?)\]\]/g;
const OPEN_ESC = "\u0000";
const CLOSE_ESC = "\u0001";

function fieldsIn(s: string, vars: Record<string, string>): string[] {
  return [...s.matchAll(FIELD_RE)].map((m) => m[1]).filter((k) => Object.hasOwn(vars, k));
}

/**
 * Render a template (syntax at the top of this file) with `vars`. Returns the rendered lines (trailing spaces
 * removed); a template that renders to nothing gives [].
 */
export function renderTemplate(tpl: string, vars: Record<string, string>): string[] {
  const out: string[] = [];
  const src = tpl.replace(/\r\n?/g, "\n").replaceAll("{{", OPEN_ESC).replaceAll("}}", CLOSE_ESC);
  for (const tline of src.split("\n")) {
    const line = tline.replace(GROUP_RE, (_m, inner: string) => (fieldsIn(inner, vars).some((k) => !vars[k]) ? "" : inner));
    let res = "";
    let last = 0;
    for (const m of line.matchAll(FIELD_RE)) {
      if (!Object.hasOwn(vars, m[1])) continue;
      res += line.slice(last, m.index);
      last = m.index! + m[0].length;
      const parts = vars[m[1]].replace(/\r\n?/g, "\n").split("\n");
      const lineStart = res.lastIndexOf("\n") + 1;
      const pad = res.slice(lineStart).replace(/[^\t]/g, " ");
      res += parts[0];
      for (const p of parts.slice(1)) res += "\n" + (p.trim() === "" ? "" : pad + p);
    }
    res += line.slice(last);
    res = res.replaceAll(OPEN_ESC, "{").replaceAll(CLOSE_ESC, "}");
    if (res.trim() === "" && tline.trim() !== "") continue; // content line that came out empty
    for (const l of res.split("\n")) out.push(l.trimEnd());
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tokens (the GUI builder's model of a template)

export type TemplateToken =
  | { kind: "text"; text: string }
  /** A field; `before` / `after` are shown only when the field has a value (an optional part `[[before{x}after]]`). */
  | { kind: "field"; name: string; before: string; after: string }
  | { kind: "break" };

const KNOWN = new Set(ALL_EMAIL_FIELDS);

function pushText(out: TemplateToken[], text: string): void {
  if (!text) return;
  const prev = out[out.length - 1];
  if (prev?.kind === "text") prev.text += text;
  else out.push({ kind: "text", text });
}

/**
 * Split a template into tokens. An optional part with exactly one known field and no other braces becomes a field
 * with before / after text; any other optional part stays text (raw), so serializeTemplate(parseTemplate(t)) === t.
 */
export function parseTemplate(tpl: string): TemplateToken[] {
  const out: TemplateToken[] = [];
  const lines = tpl.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, li) => {
    if (li > 0) out.push({ kind: "break" });
    // Scan: groups, fields, escapes, text.
    let i = 0;
    while (i < line.length) {
      if (line.startsWith("{{", i) || line.startsWith("}}", i)) {
        pushText(out, line.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (line.startsWith("[[", i)) {
        const end = line.indexOf("]]", i + 2);
        if (end >= 0) {
          const inner = line.slice(i + 2, end);
          const m = /^([^{}[\]]*)\{([a-z]+)\}([^{}[\]]*)$/.exec(inner);
          if (m && KNOWN.has(m[2])) out.push({ kind: "field", name: m[2], before: m[1], after: m[3] });
          else pushText(out, line.slice(i, end + 2));
          i = end + 2;
          continue;
        }
      }
      const f = /^\{([a-z]+)\}/.exec(line.slice(i));
      if (f && KNOWN.has(f[1])) {
        out.push({ kind: "field", name: f[1], before: "", after: "" });
        i += f[0].length;
        continue;
      }
      pushText(out, line[i]);
      i++;
    }
  });
  return out;
}

/** Template text of tokens (inverse of parseTemplate). */
export function serializeTemplate(tokens: readonly TemplateToken[]): string {
  let s = "";
  for (const t of tokens) {
    if (t.kind === "break") s += "\n";
    else if (t.kind === "text") s += t.text;
    else s += t.before || t.after ? `[[${t.before}{${t.name}}${t.after}]]` : `{${t.name}}`;
  }
  return s;
}

// ---------------------------------------------------------------------------
// JSON (export / import a format to share or keep it)

/** Marker and version of an exported format file. */
export const EMAIL_FORMAT_JSON_KIND = "pdf-reviewer/email-format";
export const EMAIL_FORMAT_JSON_VERSION = 2;

/** A format as a JSON document: `{ "kind", "version", "format": { ... } }`, pretty-printed, ending in LF. */
export function emailFormatToJson(f: EmailFormat): string {
  const format: Record<string, unknown> = {};
  for (const k of EMAIL_TEMPLATE_KEYS) format[k] = f[k];
  format.blankLineBetween = f.blankLineBetween;
  return JSON.stringify({ kind: EMAIL_FORMAT_JSON_KIND, version: EMAIL_FORMAT_JSON_VERSION, format }, null, 2) + "\n";
}

/**
 * Read a format from JSON: an exported document (emailFormatToJson) or a bare format object; formats from before
 * the cases (one `quoteItem`) are migrated (normalizeEmailFormat). Missing templates take the default.
 * Throws an Error with a short reason when the text is not JSON or has no known template in it.
 */
export function emailFormatFromJson(text: string): EmailFormat {
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("not JSON");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not a JSON object");
  const o = v as Record<string, unknown>;
  const inner = o.format && typeof o.format === "object" && !Array.isArray(o.format) ? (o.format as Record<string, unknown>) : o;
  const known = [...EMAIL_TEMPLATE_KEYS, "quoteItem", "blankLineBetween"];
  if (!known.some((k) => k in inner)) throw new Error("no email format templates found");
  for (const k of known) {
    if (k in inner && k !== "blankLineBetween" && typeof inner[k] !== "string") throw new Error(`"${k}" must be a string`);
  }
  return normalizeEmailFormat(inner);
}
