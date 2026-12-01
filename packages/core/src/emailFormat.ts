// User-defined format of the email version (email.ts). A format is a set of small text templates; the app's GUI
// builder edits the same templates as tokens (parseTemplate / serializeTemplate), so the two views stay in sync.
//
// Template syntax:
//   {name}          a field, e.g. {page}, {quote}, {comment} (see EMAIL_FIELDS); unknown names stay literal
//   [[ ... ]]       optional part (within one line, no "]]" inside): dropped when a field inside is empty, e.g. "[[, {lines}]]"
//   {{  }}          literal braces
// A template line that renders to nothing but whitespace is dropped (an intentionally blank template line is kept).
// A multi-line value (a comment) continues on the next lines with a hanging indent: as many spaces as the text in
// front of the field on its line.

export interface EmailFormat {
  /** One comment with a quote. */
  quoteItem: string;
  /** A page comment (text before the first quote of a page). */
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

export type EmailTemplateKey = "quoteItem" | "pageItem" | "lineSingle" | "lineRange" | "header" | "footer";
export const EMAIL_TEMPLATE_KEYS: readonly EmailTemplateKey[] = ["quoteItem", "pageItem", "lineSingle", "lineRange", "header", "footer"];

/** Fields offered for each template (the builder's palette). Every field can be used anywhere; others are empty. */
export const EMAIL_FIELDS: Record<EmailTemplateKey, readonly string[]> = {
  quoteItem: ["n", "page", "lines", "quote", "comment", "area", "start", "end"],
  pageItem: ["n", "page", "comment"],
  lineSingle: ["start"],
  lineRange: ["start", "end"],
  header: ["file", "reviewer", "date", "count"],
  footer: ["file", "reviewer", "date", "count"],
};
export const ALL_EMAIL_FIELDS: readonly string[] = ["n", "page", "lines", "start", "end", "quote", "comment", "area", "file", "reviewer", "date", "count"];

export const DEFAULT_EMAIL_FORMAT: EmailFormat = {
  quoteItem: '{n}. p. {page}[[, {lines}]][[, marked area ({area})]][[: "{quote}"]]\n   {comment}',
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
      quoteItem: "Page {page}[[, {lines}]][[ (marked area, {area})]]:\n[[> {quote}]]\n{comment}",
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
      quoteItem: '- p{page}[[ {lines}]][[ ({area})]][[ "{quote}"]][[: {comment}]]',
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
      quoteItem: "{n}. {page}쪽[[ {lines}]][[ (표시 영역: {area})]][[: “{quote}”]]\n   {comment}",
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

/** A stored format (settings JSON): missing or invalid fields fall back to the default. */
export function normalizeEmailFormat(raw: unknown): EmailFormat {
  const d = DEFAULT_EMAIL_FORMAT;
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const str = (k: EmailTemplateKey) => (typeof o[k] === "string" ? (o[k] as string).replace(/\r\n?/g, "\n") : d[k]);
  return {
    quoteItem: str("quoteItem"),
    pageItem: str("pageItem"),
    lineSingle: str("lineSingle"),
    lineRange: str("lineRange"),
    header: str("header"),
    footer: str("footer"),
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
