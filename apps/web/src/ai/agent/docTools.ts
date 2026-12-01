// The read-only tools the model gets over the open PDF (docs/LLM.md A.7): search_text, read_lines, outline,
// find_label. Pure: the document comes in through a DocSource (no DOM, no app state), so the tools are unit tested
// with in-memory pages (test/ai-agent-tools.test.ts). Every result that shows document lines reports them as
// `shown` (evidence for citations) and charges them as `cost` (the reading budget); the loop passes the budget
// left in ctx.linesLeft and the tools cut their output to it.
import { normalizeForMatch } from "@pdf-reviewer/core";
import { formatPageText } from "../tasks";
import type { AgentTool, Shown, ToolContext, ToolOutput } from "./types";

export interface OutlineEntry {
  title: string;
  page: number | null;
  depth: number;
}

export interface DocSource {
  numPages(): number;
  /** Line texts of a page (1-based page), or null if unavailable. */
  pageLines(page: number): Promise<string[] | null>;
  outline(): Promise<OutlineEntry[] | null>;
}

export interface DocToolsOptions {
  /** Most lines one read_lines call returns (default 80). */
  maxReadLines?: number;
  /** Most hits search_text reports (default 20). */
  maxHits?: number;
}

const MAX_SNIPPET = 200;
const MAX_OUTLINE = 200;
const MAX_DEFINITIONS = 5;
const MAX_MENTIONS = 10;
const CONTEXT = 2;

const BUDGET_ERROR: ToolOutput = { content: "The reading budget is used up; answer now.", isError: true };
const err = (content: string): ToolOutput => ({ content, isError: true });

/** Case-insensitive, ligature-proof form for matching ("ﬁ" -> "fi", whitespace runs -> one space). */
function fold(s: string): string {
  return normalizeForMatch(s.normalize("NFKC").replace(/­/g, "")).toLowerCase();
}

/** Line text cut to MAX_SNIPPET chars around char offset `at`, with "…" where cut. */
function snippet(line: string, at: number): string {
  const t = line.trim();
  if (t.length <= MAX_SNIPPET) return t;
  const start = Math.max(0, Math.min(at - 60, t.length - MAX_SNIPPET));
  const end = Math.min(t.length, start + MAX_SNIPPET);
  return (start > 0 ? "…" : "") + t.slice(start, end) + (end < t.length ? "…" : "");
}

function throwIfAborted(ctx: ToolContext) {
  if (ctx.signal?.aborted) throw new Error("Cancelled");
}

const intProp = (description: string) => ({ type: "integer", minimum: 1, description });

export function docTools(src: DocSource, opts: DocToolsOptions = {}): AgentTool[] {
  const maxReadLines = opts.maxReadLines ?? 80;
  const maxHits = opts.maxHits ?? 20;
  const cache = new Map<number, Promise<string[] | null>>();
  const lines = (page: number) => {
    let p = cache.get(page);
    if (!p) {
      p = src.pageLines(page).catch(() => null);
      cache.set(page, p);
    }
    return p;
  };

  /** Calls `fn` for every page that has text, in order. */
  async function eachPage(ctx: ToolContext, fn: (page: number, ls: string[]) => void) {
    const n = src.numPages();
    for (let p = 1; p <= n; p++) {
      throwIfAborted(ctx);
      const ls = await lines(p);
      if (ls) fn(p, ls);
    }
  }

  // -------------------------------------------------------------------------
  const searchText: AgentTool = {
    spec: {
      name: "search_text",
      description:
        "Find a word or phrase anywhere in the document. Matching ignores case, ligatures, extra spaces and hyphenated line breaks, and also finds phrases that wrap across two lines. " +
        `Returns one line per hit in the form "p.5 L12: <line text>" (page, line number, the line), in document order, at most ${maxHits} hits, with a count of the rest. ` +
        "Use it first to locate where a term, name, symbol or claim is discussed, then read around the hit with read_lines. " +
        "Cite what you found as [p.5 L12]. Prefer a short, specific query (1-4 words); a very common word returns too many hits.",
      schema: {
        type: "object",
        properties: { query: { type: "string", description: "Word or phrase to find; not a regular expression." } },
        required: ["query"],
        additionalProperties: false,
      },
    },
    async run(input, ctx) {
      const query = fold(String(input.query ?? ""));
      if (!query) return err("The query is empty. Give a word or phrase to search for.");
      if (ctx.linesLeft <= 0) return BUDGET_ERROR;
      const hits: Array<{ page: number; line: number; text: string }> = [];
      await eachPage(ctx, (page, ls) => {
        const f = ls.map(fold);
        for (let i = 0; i < ls.length; i++) {
          let at = f[i].indexOf(query);
          if (at < 0 && i + 1 < ls.length) {
            // A phrase wrapping onto the next line: join (a trailing hyphen is dropped) and require the match to
            // cross the join; matches inside one line are found on that line.
            const a = /\p{L}-$/u.test(f[i]) ? f[i].slice(0, -1) : f[i];
            const joined = /\p{L}-$/u.test(f[i]) ? a + f[i + 1] : `${a} ${f[i + 1]}`;
            const k = joined.indexOf(query);
            if (k >= 0 && k < a.length && k + query.length > a.length) at = k;
          }
          if (at >= 0) hits.push({ page, line: i + 1, text: snippet(ls[i], at) });
        }
      });
      if (!hits.length) {
        return {
          content: `No matches for "${String(input.query).trim()}". Try a shorter or different form (singular, a synonym, an abbreviation, or just the key word).`,
          hits: 0,
        };
      }
      const take = Math.min(maxHits, ctx.linesLeft, hits.length);
      const shownHits = hits.slice(0, take);
      const out = shownHits.map((h) => `p.${h.page} L${h.line}: ${h.text}`);
      if (hits.length > take) out.push(`… and ${hits.length - take} more matches; use a more specific query.`);
      return {
        content: out.join("\n"),
        hits: hits.length,
        shown: shownHits.map((h) => ({ page: h.page, from: h.line, to: h.line })),
        cost: take,
      };
    },
  };

  // -------------------------------------------------------------------------
  const readLines: AgentTool = {
    spec: {
      name: "read_lines",
      description:
        "Read the text of a page between two line numbers (inclusive). Returns the lines as \"p.12\" followed by \"<line number>| <text>\" per line. " +
        `Use it to read around a hit from search_text or find_label, or to read a section in full. At most ${maxReadLines} lines per call; if cut, the result says where to continue. ` +
        "Cite what you read as [p.12 L5] or [p.12 L5-9]. Only lines you have read can be cited.",
      schema: {
        type: "object",
        properties: {
          page: intProp("Page number, 1-based."),
          from: intProp("First line number to read, 1-based."),
          to: intProp("Last line number to read, inclusive."),
        },
        required: ["page", "from", "to"],
        additionalProperties: false,
      },
    },
    async run(input, ctx) {
      const page = Number(input.page);
      const from = Number(input.from);
      let to = Number(input.to);
      const n = src.numPages();
      if (page < 1 || page > n) return err(`Page ${page} does not exist; the document has ${n} pages.`);
      if (from > to) return err(`"from" (${from}) is after "to" (${to}). Give from <= to.`);
      if (ctx.linesLeft <= 0) return BUDGET_ERROR;
      const ls = await lines(page);
      if (!ls) return err(`The text of page ${page} is not available (scanned or unreadable page). Try another page.`);
      if (from > ls.length) return err(`Page ${page} has ${ls.length} lines.`);
      to = Math.min(to, ls.length);
      const cap = Math.min(maxReadLines, ctx.linesLeft);
      let cut = false;
      if (to - from + 1 > cap) {
        to = from + cap - 1;
        cut = true;
      }
      let content = formatPageText(page, ls, from, to);
      if (cut) content += `\n(cut at line ${to}; call read_lines with from=${to + 1} to continue)`;
      return { content, shown: [{ page, from, to }], cost: to - from + 1 };
    },
  };

  // -------------------------------------------------------------------------
  const outline: AgentTool = {
    spec: {
      name: "outline",
      description:
        "The PDF's table of contents (bookmarks): one line per entry, \"p.3  Introduction\", indented by nesting depth, plus the number of pages in the document. " +
        "Use it to see the structure of the document and to find which pages a section covers before reading. " +
        "It shows no document lines, so it costs nothing from the reading budget; not every PDF has an outline (then use search_text for headings).",
      schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    },
    async run() {
      const head = `The document has ${src.numPages()} pages.`;
      const entries = await src.outline().catch(() => null);
      if (!entries?.length) return { content: `${head}\nThis PDF has no outline. Use search_text to find section headings.`, cost: 0 };
      const rows = entries.slice(0, MAX_OUTLINE).map((e) => {
        const indent = "  ".repeat(Math.max(0, e.depth));
        return e.page === null ? `${indent}${e.title}` : `${indent}p.${e.page}  ${e.title}`;
      });
      if (entries.length > MAX_OUTLINE) rows.push(`… ${entries.length - MAX_OUTLINE} more`);
      return { content: `${head}\n${rows.join("\n")}`, cost: 0 };
    },
  };

  // -------------------------------------------------------------------------
  const findLabel: AgentTool = {
    spec: {
      name: "find_label",
      description:
        "Find where a numbered item is defined, e.g. \"Eq. 3\", \"(3)\", \"Figure 2\", \"Table 1\", \"Section 4.2\", \"Theorem 1\", \"Lemma 2\", \"Algorithm 1\", \"Appendix A\". " +
        "Returns up to 5 likely definitions (the caption, the numbered equation line, the section heading or the theorem statement) each with 2 lines of context, " +
        "then up to 10 other lines that mention the label as \"p.N LX: <line>\". " +
        "Use it when the text refers to a numbered item and you need to see it; use search_text for anything else. Cite what you read as [p.N LX].",
      schema: {
        type: "object",
        properties: { label: { type: "string", description: "The item as written in the text, e.g. \"Eq. 3\" or \"Figure 2\"." } },
        required: ["label"],
        additionalProperties: false,
      },
    },
    async run(input, ctx) {
      const raw = String(input.label ?? "").trim();
      const label = parseLabel(raw);
      if (!label) {
        return err(
          `Cannot parse the label "${raw}". Use a kind and a number, e.g. "Eq. 3", "(3)", "Figure 2", "Table 1", "Section 4.2", "Theorem 1", "Lemma 2", "Algorithm 1" or "Appendix A"; or use search_text for other text.`,
        );
      }
      if (ctx.linesLeft <= 0) return BUDGET_ERROR;
      const { definition, mention } = labelPatterns(label);
      const defs: Array<{ page: number; line: number; ls: string[] }> = [];
      const mentions: Array<{ page: number; line: number; text: string }> = [];
      await eachPage(ctx, (page, ls) => {
        for (let i = 0; i < ls.length; i++) {
          const t = ls[i].normalize("NFKC").trim();
          if (definition.some((re) => re.test(t))) defs.push({ page, line: i + 1, ls });
          else if (mention.some((re) => re.test(t))) mentions.push({ page, line: i + 1, text: snippet(ls[i], 0) });
        }
      });
      if (!defs.length && !mentions.length) {
        return {
          content: `Nothing found for "${raw}". The item may be numbered differently or only referred to by name; try search_text with a nearby word.`,
          hits: 0,
        };
      }
      let left = ctx.linesLeft;
      const parts: string[] = [];
      const shown: Shown[] = [];
      let cost = 0;
      for (const d of defs.slice(0, MAX_DEFINITIONS)) {
        const from = Math.max(1, d.line - CONTEXT);
        const to = Math.min(d.ls.length, d.line + CONTEXT);
        const size = to - from + 1;
        if (size > left) break;
        left -= size;
        cost += size;
        shown.push({ page: d.page, from, to });
        parts.push(`Likely definition (p.${d.page} L${d.line}):\n${formatPageText(d.page, d.ls, from, to)}`);
      }
      const ms: string[] = [];
      for (const m of mentions.slice(0, MAX_MENTIONS)) {
        if (left < 1) break;
        left--;
        cost++;
        shown.push({ page: m.page, from: m.line, to: m.line });
        ms.push(`p.${m.page} L${m.line}: ${m.text}`);
      }
      if (ms.length) parts.push(`Other mentions:\n${ms.join("\n")}`);
      const hits = defs.length + mentions.length;
      const reported = shown.length;
      if (!reported) return err("The reading budget is used up; answer now.");
      if (reported < Math.min(defs.length, MAX_DEFINITIONS) + Math.min(mentions.length, MAX_MENTIONS)) {
        parts.push("(output cut: the reading budget is nearly used up)");
      }
      return { content: parts.join("\n\n"), hits, shown, cost };
    },
  };

  return [searchText, readLines, outline, findLabel];
}

// ---------------------------------------------------------------------------
// Labels

type Kind = "equation" | "figure" | "table" | "section" | "theorem" | "lemma" | "definition" | "algorithm" | "appendix" | "corollary" | "proposition";

interface Label {
  kind: Kind;
  num: string;
}

const KIND_WORDS: Array<[Kind, string]> = [
  ["equation", "equation|eqs?\\.?|eqn\\.?"],
  ["figure", "figure|fig\\.?"],
  ["table", "table|tab\\.?"],
  ["section", "section|sec\\.?|§"],
  ["theorem", "theorem|thm\\.?"],
  ["lemma", "lemma|lem\\.?"],
  ["definition", "definition|def\\.?|defn\\.?"],
  ["algorithm", "algorithm|alg\\.?"],
  ["appendix", "appendix|app\\.?"],
  ["corollary", "corollary|cor\\.?"],
  ["proposition", "proposition|prop\\.?"],
];

const NUM = "[A-Za-z]?\\d+(?:\\.\\d+)*|[A-Z](?:\\.\\d+)*";

export function parseLabel(raw: string): Label | null {
  const s = raw.normalize("NFKC").trim();
  const bare = /^\(\s*(\d+(?:\.\d+)?[a-z]?)\s*\)$/.exec(s);
  if (bare) return { kind: "equation", num: bare[1] };
  for (const [kind, words] of KIND_WORDS) {
    const m = new RegExp(`^(?:${words})\\s*\\(?(${NUM})\\)?$`, "i").exec(s);
    if (m) return { kind, num: m[1] };
  }
  return null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regexes (applied to one trimmed, NFKC line) for lines that define the label and lines that merely mention it. */
function labelPatterns(l: Label): { definition: RegExp[]; mention: RegExp[] } {
  const n = esc(l.num);
  const notMore = "(?![\\d]|\\.\\d)"; // "Figure 2" must not match "Figure 21" or "Figure 2.1"
  const words = KIND_WORDS.find(([k]) => k === l.kind)![1];
  const word = `(?:${words})`;
  const named = new RegExp(`${l.kind === "section" ? "" : "\\b"}${word}\\s*\\(?${n}\\)?${notMore}`, "i");
  switch (l.kind) {
    case "equation":
      return {
        definition: [new RegExp(`\\(${n}\\)\\s*$`)],
        mention: [named, new RegExp(`\\(${n}\\)`)],
      };
    case "section":
      return {
        definition: [new RegExp(`^(?:(?:section|sec\\.?|§)\\s*)?${n}\\.?\\s+\\S`, "i")].map((re) => withNotMore(re, n)),
        mention: [named],
      };
    case "appendix":
      return {
        definition: [new RegExp(`^appendix\\s+${n}\\b`, "i"), new RegExp(`^${n}\\.?\\s+[A-Z]`)],
        mention: [named],
      };
    case "figure":
    case "table":
    case "algorithm":
      return { definition: [new RegExp(`^${word}\\s*${n}${notMore}(?:\\s*[:.|\\-\\u2013\\u2014]|\\s*$)`, "i")], mention: [named] };
    default: // theorem, lemma, definition, corollary, proposition
      return { definition: [new RegExp(`^${word}\\s*${n}${notMore}(?:\\s*[.:(]|\\s*$)`, "i")], mention: [named] };
  }
}

/** A heading's number must end where the pattern says: "4.2 Results" yes, "4.21 x" and "4.2.1 x" no. */
function withNotMore(re: RegExp, n: string): RegExp {
  return new RegExp(re.source.replace(`${n}\\.?\\s+`, `${n}(?!\\d|\\.\\d)\\.?\\s+`), re.flags);
}
