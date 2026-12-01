// Prompts and result parsing shared by the AI features (docs/LLM.md A.4). Pure (no DOM, no network): unit tested in
// test/ai-tasks.test.ts. Prompts are part of the code: English, never t(); the model is told to answer in the
// language of the user's note.
import { normalizeForMatch, parseNote, splitLines, type LineRange } from "@pdf-reviewer/core";

// ---------------------------------------------------------------------------
// Page text with line numbers (§4.4 numbering, as the app shows it)

/** "p.12\n1| text\n2| text" for lines [from, to] (1-based, inclusive; clamped). */
export function formatPageText(page: number, lines: readonly string[], from = 1, to = lines.length): string {
  const a = Math.max(1, from);
  const b = Math.min(lines.length, to);
  const out = [`p.${page}`];
  for (let i = a; i <= b; i++) out.push(`${i}| ${lines[i - 1]}`);
  return out.join("\n");
}

/** Split pages into chunks whose formatted text stays under `maxChars` (a page longer than that is cut by lines). */
export function chunkPages(pages: ReadonlyArray<{ page: number; lines: readonly string[] }>, maxChars: number): string[] {
  const chunks: string[] = [];
  let cur = "";
  const push = (s: string) => {
    if (cur && cur.length + s.length + 2 > maxChars) {
      chunks.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${s}` : s;
  };
  for (const p of pages) {
    const whole = formatPageText(p.page, p.lines);
    if (whole.length <= maxChars) {
      push(whole);
      continue;
    }
    // Too long for one request: split the page into line ranges.
    let from = 1;
    while (from <= p.lines.length) {
      let to = from;
      let size = `p.${p.page}`.length;
      while (to <= p.lines.length && size + p.lines[to - 1].length + 8 <= maxChars) {
        size += p.lines[to - 1].length + 8;
        to++;
      }
      if (to === from) to = from + 1; // a single over-long line still goes alone
      push(formatPageText(p.page, p.lines, from, to - 1));
      from = to;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

// ---------------------------------------------------------------------------
// The comment under the cursor (A1, A2)

export interface CommentTarget {
  /** "comment": a quote block and its text · "page": text before the first quote block. */
  kind: "comment" | "page";
  /** Quote text (comment only). */
  quote: string | null;
  /** Quoted line range (comment only, when the head has `line`). */
  lines: LineRange | null;
  /** Character range of the comment text in the note (may be empty: insert there). */
  bodyFrom: number;
  bodyTo: number;
  body: string;
}

function lineStarts(lines: readonly string[]): number[] {
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }
  return starts;
}

/**
 * The comment containing `offset` (or the page comment before the first quote). The body range excludes surrounding
 * blank lines; for an empty body it is the empty range right after the quote block's last line.
 */
export function commentAt(note: string, offset: number): CommentTarget {
  const text = note.replace(/\r\n?/g, "\n");
  const lines = splitLines(text);
  const starts = lineStarts(lines);
  const lineOf = (off: number) => {
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= off) i++;
    return i;
  };
  const cursorLine = lineOf(Math.max(0, Math.min(offset, text.length)));
  const s = parseNote(text);
  const bodyRange = (first: number, last: number): { from: number; to: number } => {
    let a = first;
    let b = last;
    while (a <= b && /^[ \t]*$/.test(lines[a] ?? "")) a++;
    while (b >= a && /^[ \t]*$/.test(lines[b] ?? "")) b--;
    if (a > b) {
      // Empty: right after the line before `first` (end of the quote block / start of the note).
      const at = first > 0 ? starts[first - 1] + lines[first - 1].length : 0;
      return { from: at, to: at };
    }
    return { from: starts[a], to: starts[b] + lines[b].length };
  };
  const firstQuote = s.comments[0];
  if (!firstQuote || cursorLine < firstQuote.startLine) {
    const last = firstQuote ? firstQuote.startLine - 1 : lines.length - 1;
    const r = bodyRange(0, last);
    return { kind: "page", quote: null, lines: null, bodyFrom: r.from, bodyTo: r.to, body: text.slice(r.from, r.to) };
  }
  let c = firstQuote;
  for (const x of s.comments) if (x.startLine <= cursorLine) c = x;
  const r = bodyRange(c.quote.endLine + 1, c.endLine);
  return {
    kind: "comment",
    quote: c.quote.fence.content,
    lines: c.quote.head.line ?? null,
    bodyFrom: r.from,
    bodyTo: r.to,
    body: text.slice(r.from, r.to),
  };
}

// ---------------------------------------------------------------------------
// A1: polish a comment

export interface Prompt {
  system: string;
  user: string;
}

export function polishPrompt(input: { quote: string | null; body: string; context: string | null }): Prompt {
  const system = [
    "You help a reviewer write comments on a document for its author.",
    "Rewrite the reviewer's rough comment into a clear, specific, polite request or question for the author.",
    "Rules:",
    "- Keep the language of the original comment (if it is Korean, answer in Korean, and so on).",
    "- Keep every point the reviewer made; do not add new criticism or facts that are not in the comment or the quoted text.",
    "- Be concise. Keep Markdown that the reviewer used (lists, emphasis).",
    "- Output only the rewritten comment text: no preface, no quotes around it, no code fence.",
  ].join("\n");
  const parts: string[] = [];
  if (input.quote) parts.push(`Quoted text from the document:\n<quote>\n${input.quote}\n</quote>`);
  if (input.context) parts.push(`Surrounding page text (line-numbered):\n<context>\n${input.context}\n</context>`);
  parts.push(`Reviewer's comment:\n<comment>\n${input.body}\n</comment>`);
  return { system, user: parts.join("\n\n") };
}

/** Strip wrappers some models add around a plain-text answer (code fence, <comment> tags, surrounding quotes). */
export function cleanPlainAnswer(text: string): string {
  let t = text.trim();
  const fence = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/.exec(t);
  if (fence) t = fence[2].trim();
  const tag = /^<(comment|answer)>\s*([\s\S]*?)\s*<\/\1>$/.exec(t);
  if (tag) t = tag[2].trim();
  if (t.length > 1 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("“") && t.endsWith("”")))) t = t.slice(1, -1).trim();
  return t;
}

// ---------------------------------------------------------------------------
// A2: ask about a quote / the page

export type AskPreset = "explain" | "translate" | "consistency" | "custom";

/** English names of the UI languages (used inside prompts). */
export const LANGUAGE_NAMES_EN: Record<string, string> = {
  en: "English",
  ko: "Korean",
  ja: "Japanese",
  zh: "Simplified Chinese",
  de: "German",
  fr: "French",
  it: "Italian",
  es: "Spanish",
  pt: "Portuguese",
};

export function askPrompt(input: { quote: string | null; context: string | null; question: string; uiLanguage: string }): Prompt {
  const system = [
    "You help a reviewer who is reading a document (a PDF) and writing review notes.",
    "Answer the reviewer's question about the quoted text and the page around it. Base the answer on the given text; say so when the text does not settle it.",
    `Answer in the language of the question (the reviewer's interface language is ${input.uiLanguage}).`,
    "Be concise. Plain text or simple Markdown; no preface.",
  ].join("\n");
  const parts: string[] = [];
  if (input.quote) parts.push(`Quoted text:\n<quote>\n${input.quote}\n</quote>`);
  if (input.context) parts.push(`Page text (line-numbered):\n<context>\n${input.context}\n</context>`);
  parts.push(`Question:\n${input.question}`);
  return { system, user: parts.join("\n\n") };
}


// ---------------------------------------------------------------------------
// JSON answers (A3, A4)

/** Parse a JSON object from a model answer that may be wrapped in a code fence or prose. Null when none parses. */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  const tryParse = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  let v = tryParse(t);
  if (v !== undefined) return v;
  const fence = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(t);
  if (fence) {
    v = tryParse(fence[1]);
    if (v !== undefined) return v;
  }
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    v = tryParse(t.slice(a, b + 1));
    if (v !== undefined) return v;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Quote location (A4: a suggested quote must exist on its page; line numbers come from the app, not the model)

/**
 * Find `quote` in the page's lines (§4.8 matching normalization, whole quote, first occurrence). Returns the line
 * range and the page's own text for those lines, or null.
 */
export function locateQuote(lines: readonly string[], quote: string): { lines: LineRange; text: string } | null {
  const needle = normalizeForMatch(quote);
  if (needle.length < 4) return null;
  // Normalized page text with a map from normalized offset to line index.
  let hay = "";
  const lineAt: number[] = [];
  lines.forEach((l, i) => {
    const n = normalizeForMatch(l);
    if (!n) return;
    if (hay) {
      hay += " ";
      lineAt.push(i);
    }
    for (let k = 0; k < n.length; k++) lineAt.push(i);
    hay += n;
  });
  const at = hay.indexOf(needle);
  if (at < 0) return null;
  const first = lineAt[at];
  const last = lineAt[at + needle.length - 1];
  // Quote text as §4.5 writes it: the lines, each trimmed, joined with \n, NFC.
  const text = lines.slice(first, last + 1).map((l) => l.trim()).join("\n").normalize("NFC");
  return { lines: { start: first + 1, end: last + 1 }, text };
}

/**
 * Where `expected` is now in `note`: at [from, from+len) when unchanged, else the occurrence nearest to `from`
 * (the user kept typing while a background job ran and the text moved). Null when it is gone.
 */
export function relocateRange(note: string, from: number, expected: string): number | null {
  if (note.slice(from, from + expected.length) === expected) return from;
  if (!expected.trim()) return null;
  let best: number | null = null;
  for (let i = note.indexOf(expected); i >= 0; i = note.indexOf(expected, i + 1)) {
    if (best === null || Math.abs(i - from) < Math.abs(best - from)) best = i;
  }
  return best;
}
