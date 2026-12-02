// A3: check earlier review comments against a new edition of the PDF (docs/LLM.md A.4, INITIAL_PROMPT §4.8).
// Pure (no DOM, no network): unit tested in test/ai-check.test.ts. The prompt is English and part of the code.
import { parseNote, type LineRange } from "@pdf-reviewer/core";
import { formatPageText, locateQuote, type Prompt } from "./tasks";

export type Verdict = "addressed" | "partly" | "not_addressed" | "removed" | "unclear";
export const VERDICTS: readonly Verdict[] = ["addressed", "partly", "not_addressed", "removed", "unclear"];

/** One comment (§4.3: quote block + following text) of the open review. */
export interface QuotedComment {
  /** Stable for this run: "p<page>-c<index>". */
  id: string;
  page: number;
  /** Index of the comment among the page's comments. */
  index: number;
  /** Quote fence content. */
  quote: string;
  /** Comment text after the quote block (trimmed of blank lines; may be ""). */
  body: string;
  /** `line` range of the quote head, when it has one. */
  lines: LineRange | null;
}

/** Every comment with a quote block, in page order. Comments whose quote and body are both empty are skipped. */
export function collectQuotedComments(notes: ReadonlyMap<number, string>): QuotedComment[] {
  const out: QuotedComment[] = [];
  // Pages only: key 0 is the overall comment, which has no quotes to check.
  const pages = [...notes.keys()].filter((p) => p >= 1).sort((a, b) => a - b);
  for (const page of pages) {
    const note = notes.get(page) ?? "";
    if (!note.trim()) continue;
    parseNote(note).comments.forEach((c, index) => {
      const quote = c.quote.fence.content;
      if (!quote.trim() && !c.body.trim()) return;
      out.push({ id: `p${page}-c${index}`, page, index, quote, body: c.body, lines: c.quote.head.line ?? null });
    });
  }
  return out;
}

/** A comment plus what the current PDF says around it. */
export interface CheckItem extends QuotedComment {
  /** The quote occurs on its page of this PDF (whitespace-insensitive, §4.8 normalization). */
  found: boolean;
  /** Where it was found (lines of this PDF), or null. */
  foundLines: LineRange | null;
  /**
   * The quote is not on its own page but on this other page of the PDF (it moved in the new edition): foundLines
   * and the context are from that page. Null otherwise.
   */
  foundPage: number | null;
  /** Line-numbered current text around the quote ("" when the page does not exist in this PDF). */
  context: string;
}

/** Context lines around a found quote, and around the stale head range when it was not found. */
export const CONTEXT_PAD = 12;
export const CONTEXT_PAD_NOT_FOUND = 20;

/**
 * Build the check item for one comment from its page's current lines (null: the page is not in this PDF).
 * Context: the found range ± 12 lines; not found → the head's range ± 20 lines; no range → the whole page.
 */
export function buildCheckItem(c: QuotedComment, pageLines: readonly string[] | null): CheckItem {
  if (!pageLines) return { ...c, found: false, foundLines: null, foundPage: null, context: "" };
  const loc = c.quote.trim() ? locateQuote(pageLines, c.quote) : null;
  let context: string;
  if (loc) context = formatPageText(c.page, pageLines, loc.lines.start - CONTEXT_PAD, loc.lines.end + CONTEXT_PAD);
  else if (c.lines) context = formatPageText(c.page, pageLines, c.lines.start - CONTEXT_PAD_NOT_FOUND, c.lines.end + CONTEXT_PAD_NOT_FOUND);
  else context = formatPageText(c.page, pageLines);
  return { ...c, found: !!loc, foundLines: loc?.lines ?? null, foundPage: null, context };
}

/** The check item for a comment whose quote was found on another page (`page`, its lines, where in them). */
export function buildMovedCheckItem(c: QuotedComment, page: number, pageLines: readonly string[], at: LineRange): CheckItem {
  const context = formatPageText(page, pageLines, at.start - CONTEXT_PAD, at.end + CONTEXT_PAD);
  return { ...c, found: true, foundLines: at, foundPage: page, context };
}

// ---------------------------------------------------------------------------
// Prompt, schema, batching

export const CHECK_SYSTEM = [
  "You help a reviewer check whether the author of a document addressed earlier review comments.",
  "Each item is a review comment that the reviewer wrote on an EARLIER edition of the document, attached to a quoted passage of that earlier edition.",
  "For each item you get:",
  "- <quote>: the passage the comment was attached to (text of the earlier edition).",
  "- <comment>: the reviewer's comment (may be empty: then the quote itself is the point, e.g. a typo or a passage to reconsider).",
  "- quote_found_verbatim: whether that exact passage still occurs on that page of the NEW edition (whitespace ignored).",
  "- found_on_page (only when present): the passage was not on its old page but occurs verbatim on this page of the new edition; the context is from that page.",
  '- <context>: the CURRENT text of the new edition around where the passage is or was. It starts with "p.N" (the page number) and every line is prefixed with its line number and "| ".',
  "Decide for each item:",
  "- addressed: the current text resolves what the comment asks for.",
  "- partly: some points of the comment are resolved, others are not.",
  "- not_addressed: the problem the comment points out is still present in the current text.",
  "- removed: the quoted passage no longer exists and nothing in the given text replaces it.",
  "- unclear: the given text is not enough to judge (for example the relevant passage is not in the context, or the comment asks a question that needs an answer from the author rather than a change).",
  "Rules:",
  "- Judge only from the given current text. Do not assume changes elsewhere in the document.",
  "- An unchanged passage (quote_found_verbatim true) usually means a requested change was not made, but check the surrounding lines: the fix may be nearby.",
  "- The text was extracted from a PDF: ignore line breaks, hyphenation and spacing differences.",
  "- reason: one or two sentences explaining the verdict, written in the language of the comment (if the comment is in Korean, write Korean, and so on; if the comment is empty, use the language of the quote).",
  '- evidence: a short excerpt copied from the current text that supports the verdict, without the "N| " line prefixes; "" when there is none (e.g. removed).',
  "- Return exactly one result per item, with the item's id unchanged.",
].join("\n");

export const CHECK_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: [...VERDICTS] },
          reason: { type: "string" },
          evidence: { type: "string" },
        },
        required: ["id", "verdict", "reason", "evidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

/** Text of one item in the request. `context` may be shortened to fit a batch. */
export function formatCheckItem(it: CheckItem, context: string = it.context): string {
  return [
    `<item id="${it.id}" page="${it.page}" quote_found_verbatim="${it.found}"${it.foundPage !== null && it.foundPage !== undefined ? ` found_on_page="${it.foundPage}"` : ""}>`,
    `<quote>\n${it.quote}\n</quote>`,
    `<comment>\n${it.body}\n</comment>`,
    context ? `<context>\n${context}\n</context>` : `<context>\n(page ${it.page} does not exist in the new edition)\n</context>`,
    `</item>`,
  ].join("\n");
}

const USER_HEAD = "Check these review comments against the new edition:";

/** The user message for one batch. */
export function checkUserMessage(texts: readonly string[]): string {
  return `${USER_HEAD}\n\n${texts.join("\n\n")}`;
}

export function checkPrompt(texts: readonly string[]): Prompt {
  return { system: CHECK_SYSTEM, user: checkUserMessage(texts) };
}

/** Keep the middle of a line-numbered context: drop lines from both ends until it fits `max` characters. */
export function shrinkContext(context: string, max: number): string {
  if (context.length <= max) return context;
  const lines = context.split("\n");
  const head = /^p\.\d+$/.test(lines[0] ?? "") ? lines.shift()! : null;
  let len = lines.reduce((n, l) => n + l.length + 1, head ? head.length + 1 : 0);
  let fromEnd = true;
  while (lines.length > 1 && len > max) {
    const l = fromEnd ? lines.pop()! : lines.shift()!;
    len -= l.length + 1;
    fromEnd = !fromEnd;
  }
  const out = head ? [head, ...lines].join("\n") : lines.join("\n");
  return out.length > max ? out.slice(0, Math.max(0, max)) : out;
}

export interface CheckBatch {
  items: CheckItem[];
  /** Rendered item texts (same order). */
  texts: string[];
}

/**
 * Split items into requests whose total text (system prompt + user message) stays under `maxChars`. An item too
 * large for a request on its own gets its context shortened.
 */
export function batchCheckItems(items: readonly CheckItem[], maxChars: number): CheckBatch[] {
  const budget = Math.max(1000, maxChars - CHECK_SYSTEM.length - USER_HEAD.length - 4);
  const batches: CheckBatch[] = [];
  let cur: CheckBatch = { items: [], texts: [] };
  let size = 0;
  for (const it of items) {
    let text = formatCheckItem(it);
    if (text.length > budget) {
      const overhead = text.length - it.context.length;
      text = formatCheckItem(it, shrinkContext(it.context, budget - overhead));
    }
    if (cur.items.length && size + text.length + 2 > budget) {
      batches.push(cur);
      cur = { items: [], texts: [] };
      size = 0;
    }
    cur.items.push(it);
    cur.texts.push(text);
    size += text.length + 2;
  }
  if (cur.items.length) batches.push(cur);
  return batches;
}

// ---------------------------------------------------------------------------
// Validation

export interface CheckResult {
  id: string;
  verdict: Verdict;
  reason: string;
  evidence: string;
  /** The model returned no (valid) result for this item: verdict is "unclear" with an empty reason. */
  missing?: boolean;
}

function toVerdict(v: unknown): Verdict | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (VERDICTS as readonly string[]).includes(s) ? (s as Verdict) : null;
}

/**
 * Validate a parsed answer against the batch's ids. Accepts `{results: [...]}` or a bare array. Unknown ids,
 * duplicates and entries with an invalid verdict count as `invalid`; ids without a valid result get a
 * `missing` "unclear" result.
 */
export function parseCheckResults(raw: unknown, ids: readonly string[]): { results: CheckResult[]; invalid: number; missing: number } {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { results?: unknown }).results)
      ? (raw as { results: unknown[] }).results
      : [];
  const want = new Set(ids);
  const got = new Map<string, CheckResult>();
  let invalid = 0;
  for (const r of list) {
    if (!r || typeof r !== "object") {
      invalid++;
      continue;
    }
    const o = r as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.trim() : typeof o.id === "number" ? String(o.id) : "";
    const verdict = toVerdict(o.verdict);
    if (!want.has(id) || got.has(id) || !verdict) {
      invalid++;
      continue;
    }
    got.set(id, {
      id,
      verdict,
      reason: typeof o.reason === "string" ? o.reason.trim() : "",
      evidence: typeof o.evidence === "string" ? o.evidence.trim() : "",
    });
  }
  let missing = 0;
  const results = ids.map((id) => {
    const r = got.get(id);
    if (r) return r;
    missing++;
    return { id, verdict: "unclear" as const, reason: "", evidence: "", missing: true };
  });
  return { results, invalid, missing };
}

/** Errors that will repeat for every later request (stop instead of trying the next batch). */
export function isFatalAiErrorKind(kind: string): boolean {
  return kind === "aborted" || kind === "auth" || kind === "config";
}

// ---------------------------------------------------------------------------
// Writing a verdict into the note

/** The line added after a comment: `**Addressed** — reason` (one line; whitespace in the reason collapsed). */
export function verdictLine(label: string, reason: string): string {
  const r = reason.replace(/\s+/g, " ").trim();
  return r ? `**${label}** — ${r}` : `**${label}**`;
}

/**
 * Where to add `line` after a comment in `note`: re-locate the comment by its quote text and body (preferring the
 * same index when several match), then insert after its last non-blank line (the body, or the quote block when the
 * body is empty), separated by a blank line. Null when the comment cannot be found any more.
 */
export function planVerdictInsertion(
  note: string,
  target: { quote: string; body: string; index: number },
  line: string,
): { offset: number; insert: string } | null {
  const st = parseNote(note);
  const matches = st.comments.map((c, i) => ({ c, i })).filter(({ c }) => c.quote.fence.content === target.quote && c.body === target.body);
  if (!matches.length) return null;
  const { c } = matches.find((m) => m.i === target.index) ?? matches[0];
  // Raw lines (split on \n only) so offsets index into `note` itself.
  const raw = note.split("\n");
  let last = c.endLine;
  while (last > c.quote.endLine && /^[ \t\r]*$/.test(raw[last] ?? "")) last--;
  let offset = 0;
  for (let i = 0; i < last; i++) offset += raw[i].length + 1;
  offset += raw[last].replace(/\r$/, "").length;
  return { offset, insert: `\n\n${line}` };
}
