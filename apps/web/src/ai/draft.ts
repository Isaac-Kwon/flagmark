// A4: suggest first-pass review comments (docs/LLM.md A.4). Pure (no DOM, no network): unit tested in
// test/ai-draft.test.ts. Line numbers always come from the app (locateQuote), never from the model; a suggestion
// whose quote is not on its page is dropped.
import { formatQuoteBlock, normalizeForMatch, type LineRange } from "@pdf-reviewer/core";
import { locateQuote, type Prompt } from "./tasks";

export type Aspect = "typo" | "consistency" | "terminology" | "clarity";
export const ASPECTS: readonly Aspect[] = ["typo", "consistency", "terminology", "clarity"];
export const DEFAULT_ASPECTS: readonly Aspect[] = ["typo", "consistency", "terminology"];

/** At most this many suggestions per request (the prompt asks for it; extra ones are cut). */
export const MAX_PER_CHUNK = 15;

const ASPECT_TEXT: Record<Aspect, string> = {
  typo: "- typo: spelling mistakes, typos, grammar errors, wrong or missing words, wrong punctuation.",
  consistency:
    "- consistency: numbers that disagree (a total that does not match its parts, a value stated differently in two places), wrong or mixed units, references to figures, tables, sections, equations or citations that do not match what they point to.",
  terminology: "- terminology: the same thing named in different ways, inconsistent spelling, capitalization or abbreviation of a term.",
  clarity: "- clarity: ambiguous sentences, claims that are not supported by the text or a citation, terms or abbreviations used without definition.",
};

/** Selected aspects in canonical order (empty selection → the defaults). */
export function normalizeAspects(aspects: readonly Aspect[]): Aspect[] {
  const set = new Set(aspects);
  const out = ASPECTS.filter((a) => set.has(a));
  return out.length ? out : [...DEFAULT_ASPECTS];
}

export function draftSystem(aspects: readonly Aspect[]): string {
  const sel = normalizeAspects(aspects);
  return [
    "You are an experienced copy editor helping a reviewer prepare comments on a document (a PDF) for its author.",
    'You get part of the document\'s text, page by page. Each page starts with a line "p.N" (N is the page number), and every text line is prefixed with its line number and "| ".',
    "The text was extracted from a PDF: line breaks, hyphenation, spacing, running headers and footers, page numbers and formulas may be garbled. Do not report such extraction artifacts.",
    "Find real problems of these kinds only:",
    ...sel.map((a) => ASPECT_TEXT[a]),
    "Rules:",
    "- Report only real problems you are confident about. No praise, no general remarks, no matters of taste.",
    `- At most ${MAX_PER_CHUNK} comments for this part of the document; prefer the most important ones. Return an empty list when there is nothing to report.`,
    '- quote: a short exact excerpt (a few words, at most one sentence) that pinpoints the problem, copied character for character from the page text, without the "N| " line prefixes. It must occur on the page given in "page".',
    "- comment: what is wrong and, where possible, the fix. Write it for the author, concisely (one or two sentences), in the language of the document.",
    '- page: the page number from the "p.N" line of the page the quote is on.',
    `- aspect: one of ${sel.map((a) => `"${a}"`).join(", ")}.`,
  ].join("\n");
}

export function draftUserMessage(chunk: string, part: number, parts: number): string {
  const which = parts > 1 ? ` (part ${part} of ${parts})` : "";
  return `Document text${which}:\n<document>\n${chunk}\n</document>`;
}

export function draftPrompt(aspects: readonly Aspect[], chunk: string, part: number, parts: number): Prompt {
  return { system: draftSystem(aspects), user: draftUserMessage(chunk, part, parts) };
}

export function draftSchema(aspects: readonly Aspect[]): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      comments: {
        type: "array",
        items: {
          type: "object",
          properties: {
            page: { type: "integer" },
            quote: { type: "string" },
            comment: { type: "string" },
            aspect: { type: "string", enum: normalizeAspects(aspects) },
          },
          required: ["page", "quote", "comment", "aspect"],
          additionalProperties: false,
        },
      },
    },
    required: ["comments"],
    additionalProperties: false,
  };
}

/** Page numbers present in a chunk made by chunkPages ("p.N" header lines). */
export function chunkPageNumbers(chunk: string): number[] {
  const out: number[] = [];
  for (const m of chunk.matchAll(/^p\.(\d+)$/gm)) {
    const n = Number(m[1]);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** Chunk budget: the provider's limit minus the system prompt and wrapper. */
export function draftChunkBudget(maxInputChars: number, aspects: readonly Aspect[]): number {
  return Math.max(1000, maxInputChars - draftSystem(aspects).length - 80);
}

// ---------------------------------------------------------------------------
// Validation

export interface Suggestion {
  /** Stable key: page, lines and comment. */
  key: string;
  page: number;
  /** From the app's own text, never from the model. */
  lines: LineRange;
  /** The quote as it appears on the page (the page's own characters and line breaks). */
  quote: string;
  comment: string;
  aspect: Aspect;
  /** The page the model named, when the quote was found on another page instead. */
  claimedPage?: number | null;
}

/**
 * A suggestion whose quote is not on the page the model named. It is not thrown away: the runner looks for the
 * quote on the other pages (findQuoteInPages); what is found nowhere is shown to the user with the model's text.
 */
export interface UnplacedSuggestion {
  key: string;
  /** Page the model named (null: none / not a number). */
  page: number | null;
  /** The quote as the model wrote it. */
  quote: string;
  comment: string;
  aspect: Aspect;
}

/**
 * Where `quote` occurs in the given pages: pages nearest to `near` are tried first (a model that names the wrong
 * page is usually off by one or two). Null when it is on none of them.
 */
export function findQuoteInPages(
  pages: ReadonlyArray<{ page: number; lines: readonly string[] }>,
  quote: string,
  near: number | null,
): { page: number; lines: LineRange; text: string } | null {
  const bare = unquote(quote);
  const order = [...pages].sort((a, b) => (near === null ? a.page - b.page : Math.abs(a.page - near) - Math.abs(b.page - near) || a.page - b.page));
  for (const p of order) {
    const loc = locateExcerpt(p.lines, quote) ?? (bare ? locateExcerpt(p.lines, bare) : null);
    if (loc) return { page: p.page, lines: loc.lines, text: loc.text };
  }
  return null;
}

/** The suggestion for an unplaced one whose quote was found on `hit.page`. */
export function placeSuggestion(u: UnplacedSuggestion, hit: { page: number; lines: LineRange; text: string }): Suggestion {
  return {
    key: suggestionKey(hit.page, hit.lines, u.comment),
    page: hit.page,
    lines: hit.lines,
    quote: hit.text,
    comment: u.comment,
    aspect: u.aspect,
    claimedPage: u.page,
  };
}

/** Remove "12| " line prefixes a model may copy into a quote. */
export function cleanQuote(q: string): string {
  return q
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\d+\|\s?/, ""))
    .join("\n")
    .trim();
}

/** The quote without surrounding quotation marks (some models add them), or null when there are none. */
export function unquote(s: string): string | null {
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["“", "”"],
    ["'", "'"],
    ["‘", "’"],
    ["「", "」"],
  ];
  for (const [a, b] of pairs) {
    if (s.length > 2 && s.startsWith(a) && s.endsWith(b)) return s.slice(a.length, s.length - b.length).trim();
  }
  return null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find a quote on a page: the line range (from locateQuote) and the exact excerpt as the page writes it (the
 * matched characters only, with the page's line breaks), like a quote the user selected. Null when not found.
 */
export function locateExcerpt(lines: readonly string[], quote: string): { lines: LineRange; text: string } | null {
  const loc = locateQuote(lines, quote);
  if (!loc) return null;
  const tokens = normalizeForMatch(quote).split(" ").filter(Boolean);
  const re = new RegExp(tokens.map(escapeRe).join("\\s+"), "u");
  const m = re.exec(loc.text);
  return { lines: loc.lines, text: m ? m[0] : loc.text };
}

function suggestionKey(page: number, lines: LineRange, comment: string): string {
  return `${page}:${lines.start}-${lines.end}:${comment.replace(/\s+/g, " ").trim()}`;
}

/**
 * Validate a parsed answer for one chunk. `pages` holds the current lines of the chunk's pages; a suggestion on a
 * page outside it, with an aspect outside `aspects`, an empty comment or a malformed entry counts as `invalid`;
 * one whose quote is not found on its page counts as `dropped`. Duplicates (same page, lines and comment) are
 * removed. At most MAX_PER_CHUNK are kept.
 */
export function validateSuggestions(
  raw: unknown,
  pages: ReadonlyMap<number, readonly string[]>,
  aspects: readonly Aspect[],
): { suggestions: Suggestion[]; dropped: number; invalid: number; unplaced: UnplacedSuggestion[] } {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { comments?: unknown }).comments)
      ? (raw as { comments: unknown[] }).comments
      : [];
  const allowed = new Set(normalizeAspects(aspects));
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const unplaced: UnplacedSuggestion[] = [];
  let dropped = 0;
  let invalid = 0;
  for (const r of list) {
    if (!r || typeof r !== "object") {
      invalid++;
      continue;
    }
    const o = r as Record<string, unknown>;
    const page = typeof o.page === "number" ? o.page : typeof o.page === "string" ? Number(o.page.replace(/^p\.?\s*/i, "")) : NaN;
    const aspect = typeof o.aspect === "string" ? (o.aspect.trim().toLowerCase() as Aspect) : null;
    const comment = typeof o.comment === "string" ? o.comment.trim() : "";
    const quote = typeof o.quote === "string" ? cleanQuote(o.quote) : "";
    const lines = Number.isInteger(page) ? pages.get(page) : undefined;
    if (!aspect || !allowed.has(aspect) || !comment || !quote) {
      invalid++;
      continue;
    }
    if (!lines) {
      // A page outside this request (or none): kept so the runner can look for the quote elsewhere.
      dropped++;
      unplaced.push({ key: `u:${Number.isInteger(page) ? page : "?"}:${quote}:${comment}`, page: Number.isInteger(page) ? page : null, quote, comment, aspect });
      continue;
    }
    const bare = unquote(quote);
    const loc = locateExcerpt(lines, quote) ?? (bare ? locateExcerpt(lines, bare) : null);
    if (!loc) {
      dropped++;
      unplaced.push({ key: `u:${page}:${quote}:${comment}`, page, quote, comment, aspect });
      continue;
    }
    const key = suggestionKey(page, loc.lines, comment);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, page, lines: loc.lines, quote: loc.text, comment, aspect });
  }
  return { suggestions: out.slice(0, MAX_PER_CHUNK), dropped, invalid, unplaced: unplaced.slice(0, MAX_PER_CHUNK) };
}

/** Merge new suggestions into a list: skip duplicates, keep page / line order. */
export function mergeSuggestions(list: readonly Suggestion[], add: readonly Suggestion[]): Suggestion[] {
  const keys = new Set(list.map((s) => s.key));
  const out = [...list];
  for (const s of add) {
    if (keys.has(s.key)) continue;
    keys.add(s.key);
    out.push(s);
  }
  return out.sort((a, b) => a.page - b.page || a.lines.start - b.lines.start || a.lines.end - b.lines.end);
}

/**
 * The note text for a suggestion: the quote block exactly as a user-inserted quote (§4.5: head, fence, blank line)
 * followed by the comment. formatQuoteBlock already ends with "\n\n", so the comment goes right after it.
 */
export function suggestionBlock(s: { lines: LineRange; quote: string }, comment: string): string {
  return formatQuoteBlock({ lines: s.lines, text: s.quote }) + comment.trim();
}

/** Pages of a range: "all" → 1..numPages; "range" → clamped and ordered from..to. */
export function pageRange(kind: "all" | "current" | "range", numPages: number, current: number, from: number, to: number): number[] {
  if (numPages < 1) return [];
  const clamp = (n: number) => Math.max(1, Math.min(numPages, Math.round(Number.isFinite(n) ? n : 1)));
  let a: number;
  let b: number;
  if (kind === "all") [a, b] = [1, numPages];
  else if (kind === "current") a = b = clamp(current);
  else {
    a = clamp(from);
    b = clamp(to);
    if (a > b) [a, b] = [b, a];
  }
  const out: number[] = [];
  for (let p = a; p <= b; p++) out.push(p);
  return out;
}
