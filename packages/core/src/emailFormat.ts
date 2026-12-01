// User-defined format of the email version (email.ts). A format is a set of small text templates; the app's GUI
// builder edits the same templates as tokens (parseTemplate / serializeTemplate), so the two views stay in sync.
//
// Every comment falls into exactly one CASE, and each case has its own template:
//   quoteLines    a quote with line numbers (see below)
//   quoteNoLines  a quote without line numbers
//   areaItem      no quote: a marked area of a page without text
//   pageItem      no quote: a page comment (text before the first quote of a page)
// ("No quote, with line numbers" cannot happen: line numbers are found through the quote.)
// Which line numbers a quote gets is an option of the output (email.ts EmailOptions.lineNumbers): the ones printed
// in the PDF (LaTeX lineno), PDF Reviewer's own (the quote head's `line`), or none.
//
// Grouped by page (EmailOptions.groupByPage), each page starts with the pageHeading template and {page} is empty in
// the comment templates, so the presets put the page in an optional part ("[[p. {page}, ]]") that drops out there.
//
// Each comment starts with the list MARKER of the format ("1. ", "1) ", "- ", "• " or nothing) and its further lines
// are indented by the marker's width, so the templates themselves carry no numbering and switching the marker
// keeps everything aligned. ({n} is still a field, for templates that place the number themselves.)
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

/** List marker in front of every comment. */
export type EmailMarker = "number" | "paren" | "dash" | "bullet" | "none";
export const EMAIL_MARKERS: readonly EmailMarker[] = ["number", "paren", "dash", "bullet", "none"];

/** The marker text of comment number `n` (1-based), e.g. "3. "; "" for none. */
export function markerText(m: EmailMarker, n: number): string {
  switch (m) {
    case "number":
      return `${n}. `;
    case "paren":
      return `${n}) `;
    case "dash":
      return "- ";
    case "bullet":
      return "• ";
    case "none":
      return "";
  }
}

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
  /** Heading of each page's comments when the email is grouped by page. */
  pageHeading: string;
  /** Text before the comments (greeting); "" = none. */
  header: string;
  /** Text after the comments (closing); "" = none. */
  footer: string;
  /** List marker in front of each comment. */
  marker: EmailMarker;
  /** Blank line between comments. */
  blankLineBetween: boolean;
}

export type EmailTemplateKey = EmailCase | "lineSingle" | "lineRange" | "pageHeading" | "header" | "footer";
export const EMAIL_TEMPLATE_KEYS: readonly EmailTemplateKey[] = [...EMAIL_CASES, "lineSingle", "lineRange", "pageHeading", "header", "footer"];

/** Fields that have a value in each template (the builder's palette). Others render empty there. */
export const EMAIL_FIELDS: Record<EmailTemplateKey, readonly string[]> = {
  quoteLines: ["page", "lines", "quote", "comment", "start", "end", "n"],
  quoteNoLines: ["page", "quote", "comment", "n"],
  areaItem: ["page", "area", "comment", "n"],
  pageItem: ["page", "comment", "n"],
  lineSingle: ["start"],
  lineRange: ["start", "end"],
  pageHeading: ["page"],
  header: ["file", "reviewer", "date", "count"],
  footer: ["file", "reviewer", "date", "count"],
};
export const ALL_EMAIL_FIELDS: readonly string[] = ["n", "page", "lines", "start", "end", "quote", "comment", "area", "file", "reviewer", "date", "count"];

export const DEFAULT_EMAIL_FORMAT: EmailFormat = {
  quoteLines: '[[p. {page}, ]]{lines}: "{quote}"\n{comment}',
  quoteNoLines: '[[p. {page}: ]]"{quote}"\n{comment}',
  areaItem: "[[p. {page}, ]]marked area ({area})\n{comment}",
  pageItem: "[[p. {page}: ]]{comment}",
  lineSingle: "l. {start}",
  lineRange: "ll. {start}–{end}",
  pageHeading: "Page {page}",
  header: "",
  footer: "",
  marker: "number",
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
      quoteLines: "[[Page {page}, ]]{lines}:\n> {quote}\n{comment}",
      quoteNoLines: "[[Page {page}:]]\n> {quote}\n{comment}",
      areaItem: "[[Page {page} ]](marked area, {area}):\n{comment}",
      pageItem: "[[Page {page}:]]\n{comment}",
      lineSingle: "line {start}",
      lineRange: "lines {start}–{end}",
      pageHeading: "Page {page}",
      header: "",
      footer: "",
      marker: "none",
      blankLineBetween: true,
    },
  },
  {
    id: "compact",
    format: {
      quoteLines: '[[p{page} ]]{lines} "{quote}"[[: {comment}]]',
      quoteNoLines: '[[p{page} ]]"{quote}"[[: {comment}]]',
      areaItem: "[[p{page} ]]({area})[[: {comment}]]",
      pageItem: "[[p{page}: ]]{comment}",
      lineSingle: "L{start}",
      lineRange: "L{start}-{end}",
      pageHeading: "p{page}:",
      header: "",
      footer: "",
      marker: "dash",
      blankLineBetween: false,
    },
  },
  {
    id: "korean",
    format: {
      quoteLines: "[[{page}쪽 ]]{lines}: “{quote}”\n{comment}",
      quoteNoLines: "[[{page}쪽: ]]“{quote}”\n{comment}",
      areaItem: "[[{page}쪽 ]](표시 영역: {area})\n{comment}",
      pageItem: "[[{page}쪽: ]]{comment}",
      lineSingle: "{start}행",
      lineRange: "{start}–{end}행",
      pageHeading: "{page}쪽",
      header: "",
      footer: "",
      marker: "number",
      blankLineBetween: true,
    },
  },
];

/** The preset equal to `f`, or null (custom). */
export function matchingPreset(f: EmailFormat): EmailPreset["id"] | null {
  for (const p of EMAIL_PRESETS) {
    if (
      EMAIL_TEMPLATE_KEYS.every((k) => p.format[k] === f[k]) &&
      p.format.blankLineBetween === f.blankLineBetween &&
      p.format.marker === f.marker
    ) {
      return p.id;
    }
  }
  return null;
}

/**
 * Comment templates of the presets before grouping by page (bare {page}), mapped to the current ones (page in an
 * optional part). A stored or imported copy of an old preset template is upgraded, so it renders the same ungrouped
 * and drops the page when grouped.
 */
const OLD_PRESET_TEMPLATES: ReadonlyMap<string, string> = new Map([
  ['p. {page}, {lines}: "{quote}"\n{comment}', '[[p. {page}, ]]{lines}: "{quote}"\n{comment}'],
  ['p. {page}: "{quote}"\n{comment}', '[[p. {page}: ]]"{quote}"\n{comment}'],
  ["p. {page}, marked area ({area})\n{comment}", "[[p. {page}, ]]marked area ({area})\n{comment}"],
  ["p. {page}: {comment}", "[[p. {page}: ]]{comment}"],
  ["Page {page}, {lines}:\n> {quote}\n{comment}", "[[Page {page}, ]]{lines}:\n> {quote}\n{comment}"],
  ["Page {page}:\n> {quote}\n{comment}", "[[Page {page}:]]\n> {quote}\n{comment}"],
  ["Page {page} (marked area, {area}):\n{comment}", "[[Page {page} ]](marked area, {area}):\n{comment}"],
  ["Page {page}:\n{comment}", "[[Page {page}:]]\n{comment}"],
  ['p{page} {lines} "{quote}"[[: {comment}]]', '[[p{page} ]]{lines} "{quote}"[[: {comment}]]'],
  ['p{page} "{quote}"[[: {comment}]]', '[[p{page} ]]"{quote}"[[: {comment}]]'],
  ["p{page} ({area})[[: {comment}]]", "[[p{page} ]]({area})[[: {comment}]]"],
  ["p{page}: {comment}", "[[p{page}: ]]{comment}"],
  ["{page}쪽 {lines}: “{quote}”\n{comment}", "[[{page}쪽 ]]{lines}: “{quote}”\n{comment}"],
  ["{page}쪽: “{quote}”\n{comment}", "[[{page}쪽: ]]“{quote}”\n{comment}"],
  ["{page}쪽 (표시 영역: {area})\n{comment}", "[[{page}쪽 ]](표시 영역: {area})\n{comment}"],
  ["{page}쪽: {comment}", "[[{page}쪽: ]]{comment}"],
]);

/**
 * A stored format (settings JSON): missing or invalid fields fall back to the default.
 * Older formats are migrated so they render as before:
 * - before the cases (one `quoteItem` for every comment with a quote or area): that template serves all three;
 * - before the marker (no `marker` key): the templates number themselves ({n}), so the marker is "none";
 * - before grouping by page: copies of the old preset comment templates are upgraded (OLD_PRESET_TEMPLATES), and
 *   the page heading is the default one.
 */
export function normalizeEmailFormat(raw: unknown): EmailFormat {
  const d = DEFAULT_EMAIL_FORMAT;
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const s = (k: string): string | undefined => (typeof o[k] === "string" ? (o[k] as string).replace(/\r\n?/g, "\n") : undefined);
  const up = (v: string | undefined): string | undefined => (v === undefined ? v : (OLD_PRESET_TEMPLATES.get(v) ?? v));
  const legacy = up(s("quoteItem"));
  const hasTemplates = [...EMAIL_TEMPLATE_KEYS, "quoteItem"].some((k) => typeof o[k] === "string");
  const marker: EmailMarker = (EMAIL_MARKERS as readonly unknown[]).includes(o.marker)
    ? (o.marker as EmailMarker)
    : hasTemplates
      ? "none"
      : d.marker;
  return {
    quoteLines: up(s("quoteLines")) ?? legacy ?? d.quoteLines,
    quoteNoLines: up(s("quoteNoLines")) ?? legacy ?? d.quoteNoLines,
    areaItem: up(s("areaItem")) ?? legacy ?? d.areaItem,
    pageItem: up(s("pageItem")) ?? d.pageItem,
    lineSingle: s("lineSingle") ?? d.lineSingle,
    lineRange: s("lineRange") ?? d.lineRange,
    pageHeading: s("pageHeading") ?? d.pageHeading,
    header: s("header") ?? d.header,
    footer: s("footer") ?? d.footer,
    marker,
    blankLineBetween: typeof o.blankLineBetween === "boolean" ? o.blankLineBetween : d.blankLineBetween,
  };
}

/** Matches a leading "{n}" numbering at the start of a template line: "{n}. ", "{n}) ", "{n}: ", "{n} ", "[[{n}. ]]". */
const LEADING_N_RE = /^([ \t]*)(?:\[\[\{n\}[.):]?[ \t]*\]\]|\{n\}[.):]?[ \t]*)/;

/** True when a comment template numbers itself ({n} at the start of a line). */
export function hasLeadingNumbers(f: EmailFormat): boolean {
  return EMAIL_CASES.some((k) => f[k].split("\n").some((l) => LEADING_N_RE.test(l)));
}

/**
 * Remove the "{n}." numbering at the start of every line of the comment templates at once, and the indentation that
 * only lined text up under it on the following lines (as wide as the removed number, at most), so the marker can
 * take over. Other templates and other uses of {n} are left alone.
 */
export function removeLeadingNumbers(f: EmailFormat): EmailFormat {
  const out = { ...f };
  for (const k of EMAIL_CASES) {
    const lines = f[k].split("\n");
    let width = 0;
    out[k] = lines
      .map((l) => {
        const m = LEADING_N_RE.exec(l);
        if (m) {
          width = Math.max(width, 3); // "1. " as rendered
          return m[1] + l.slice(m[0].length);
        }
        if (width > 0) {
          const ind = /^ */.exec(l)![0].length;
          return l.slice(Math.min(ind, width));
        }
        return l;
      })
      .join("\n");
  }
  return out;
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

/** A piece of rendered text; `field` names the template field it came from (undefined = template text). */
export interface TemplateSpan {
  text: string;
  field?: string;
}

const unescape = (s: string) => s.replaceAll(OPEN_ESC, "{").replaceAll(CLOSE_ESC, "}");

/**
 * Render a template (syntax at the top of this file) with `vars`, keeping track of which field produced which
 * text: one array of spans per output line (trailing spaces removed). A template that renders to nothing gives [].
 * A multi-line value continues on new lines after a pad (template text) as wide as the text in front of it.
 */
export function renderTemplateSpans(tpl: string, vars: Record<string, string>): TemplateSpan[][] {
  const out: TemplateSpan[][] = [];
  const src = tpl.replace(/\r\n?/g, "\n").replaceAll("{{", OPEN_ESC).replaceAll("}}", CLOSE_ESC);
  for (const tline of src.split("\n")) {
    const line = tline.replace(GROUP_RE, (_m, inner: string) => (fieldsIn(inner, vars).some((k) => !vars[k]) ? "" : inner));
    let cur: TemplateSpan[] = [];
    const lines: TemplateSpan[][] = [cur];
    let col = ""; // text of the current output line so far (for the hanging indent)
    const push = (text: string, field?: string) => {
      if (!text) return;
      const prev = cur[cur.length - 1];
      if (prev && prev.field === field) prev.text += text;
      else cur.push(field === undefined ? { text } : { text, field });
      col += text;
    };
    let last = 0;
    for (const m of line.matchAll(FIELD_RE)) {
      if (!Object.hasOwn(vars, m[1])) continue;
      push(unescape(line.slice(last, m.index)));
      last = m.index! + m[0].length;
      const parts = vars[m[1]].replace(/\r\n?/g, "\n").split("\n");
      const pad = col.replace(/[^\t]/g, " ");
      push(parts[0], m[1]);
      for (const p of parts.slice(1)) {
        cur = [];
        lines.push(cur);
        col = "";
        if (p.trim() === "") continue;
        push(pad);
        push(p, m[1]);
      }
    }
    push(unescape(line.slice(last)));
    if (lines.every((l) => l.every((s) => s.text.trim() === "")) && tline.trim() !== "") continue; // content line that came out empty
    for (const l of lines) {
      // trimEnd across spans
      while (l.length) {
        const s = l[l.length - 1];
        s.text = s.text.trimEnd();
        if (s.text) break;
        l.pop();
      }
      out.push(l);
    }
  }
  return out;
}

/** Plain text of span lines. */
export function spanLinesText(lines: readonly TemplateSpan[][]): string[] {
  return lines.map((l) => l.map((s) => s.text).join(""));
}

/**
 * Render a template (syntax at the top of this file) with `vars`. Returns the rendered lines (trailing spaces
 * removed); a template that renders to nothing gives [].
 */
export function renderTemplate(tpl: string, vars: Record<string, string>): string[] {
  return spanLinesText(renderTemplateSpans(tpl, vars));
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
export const EMAIL_FORMAT_JSON_VERSION = 4;

/** A format as a JSON document: `{ "kind", "version", "format": { ... } }`, pretty-printed, ending in LF. */
export function emailFormatToJson(f: EmailFormat): string {
  const format: Record<string, unknown> = {};
  for (const k of EMAIL_TEMPLATE_KEYS) format[k] = f[k];
  format.marker = f.marker;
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
  const known = [...EMAIL_TEMPLATE_KEYS, "quoteItem", "marker", "blankLineBetween"];
  if (!known.some((k) => k in inner)) throw new Error("no email format templates found");
  for (const k of known) {
    if (k in inner && k !== "blankLineBetween" && typeof inner[k] !== "string") throw new Error(`"${k}" must be a string`);
  }
  if ("marker" in inner && !(EMAIL_MARKERS as readonly unknown[]).includes(inner.marker)) {
    throw new Error(`"marker" must be one of ${EMAIL_MARKERS.join(", ")}`);
  }
  return normalizeEmailFormat(inner);
}
