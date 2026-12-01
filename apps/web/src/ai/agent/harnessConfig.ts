// The reviewer's own harness settings (docs/LLM.md A.8): the instructions the AI gets for Ask and for document
// exploration, which exploration tools it may use and how they are described, and the budgets. Only what the
// reviewer changed is stored (null / missing = the built-in default), so improved defaults still reach everyone who
// didn't touch a field. Pure and light (no tool code): config.ts parses it, the settings UI and ask.tsx apply it.
import type { AiAdapter } from "../config";
import type { AgentTool, Budget } from "./types";

/** Names of the exploration tools (agent/docTools.ts; a unit test keeps the two in step). */
export const TOOL_NAMES = ["search_text", "find_label", "read_lines", "outline"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolOverride {
  /** false = not offered to the AI. */
  enabled?: boolean;
  /** Replaces the built-in description (the tool's prompt text). */
  description?: string;
}

export interface HarnessSettings {
  /** Ask's system prompt template ({language}); null = built-in (tasks.ts DEFAULT_ASK_SYSTEM). */
  askSystem: string | null;
  /** Exploration instructions template ({pages}, {maxLines}, {tools}); null = built-in. */
  exploreInstructions: string | null;
  tools: Partial<Record<ToolName, ToolOverride>>;
  /** Per adapter: Claude, and OpenAI-compatible (local) servers. */
  budgets: Record<AiAdapter, Partial<Budget>>;
}

export const DEFAULT_BUDGETS: Record<AiAdapter, Budget> = {
  anthropic: { maxToolTurns: 8, maxLines: 1200, maxCallsPerTurn: 6 },
  // Local models: short context windows (Ollama's default silently truncates) and weaker tool use.
  openai: { maxToolTurns: 5, maxLines: 300, maxCallsPerTurn: 4 },
};

/** Allowed range of each budget field (the settings UI clamps to it, parsing drops what is outside). */
export const BUDGET_LIMITS: Record<keyof Budget, { min: number; max: number }> = {
  maxToolTurns: { min: 1, max: 20 },
  maxLines: { min: 20, max: 5000 },
  maxCallsPerTurn: { min: 1, max: 12 },
};

/** Longest stored instruction or description. */
export const MAX_TEMPLATE_CHARS = 20_000;

export const DEFAULT_EXPLORE_INSTRUCTIONS = [
  "You can look through the whole document ({pages} pages) with tools before you answer: {tools}.",
  "- The quote and the text around it are given below. Use the tools when the answer depends on text elsewhere: a symbol, term or abbreviation defined earlier, an equation, figure, table or section the passage refers to, or a claim to compare with another part. Do not use them when the given text settles the question.",
  "- Make a few targeted calls; independent calls can go in the same turn. Reading is limited to about {maxLines} lines in total, so read only the lines you need.",
  "- Cite the document for each statement that relies on it, as [p.5 L12] or [p.5 L12-14], with the page and line numbers shown in the given text and in tool results. Cite only lines you have seen.",
  "- If the document does not settle the question, say so and say what you looked for.",
  "- Your final message is the answer itself, for the reviewer; do not describe your searches in it.",
].join("\n");

/** Placeholders each template understands, with what they stand for (shown in the settings). */
export const TEMPLATE_VARS = {
  askSystem: ["language"],
  exploreInstructions: ["pages", "maxLines", "tools"],
} as const;

export function emptyHarness(): HarnessSettings {
  return { askSystem: null, exploreInstructions: null, tools: {}, budgets: { anthropic: {}, openai: {} } };
}

/** Replaces {name} for the given names only; other braces stay as written. */
export function fillTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function cleanText(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  return v.slice(0, MAX_TEMPLATE_CHARS);
}

function cleanBudget(v: unknown): Partial<Budget> {
  const out: Partial<Budget> = {};
  if (!isObject(v)) return out;
  for (const k of Object.keys(BUDGET_LIMITS) as (keyof Budget)[]) {
    const n = v[k];
    const { min, max } = BUDGET_LIMITS[k];
    if (typeof n === "number" && Number.isInteger(n) && n >= min && n <= max) out[k] = n;
  }
  return out;
}

/** Stored JSON → settings; anything invalid falls back to the default. */
export function parseHarness(raw: unknown): HarnessSettings {
  const h = emptyHarness();
  if (!isObject(raw)) return h;
  h.askSystem = cleanText(raw.askSystem);
  h.exploreInstructions = cleanText(raw.exploreInstructions);
  const tools = isObject(raw.tools) ? raw.tools : {};
  for (const name of TOOL_NAMES) {
    const t = tools[name];
    if (!isObject(t)) continue;
    const o: ToolOverride = {};
    if (t.enabled === false) o.enabled = false;
    const d = cleanText(t.description);
    if (d) o.description = d;
    if (Object.keys(o).length) h.tools[name] = o;
  }
  const b = isObject(raw.budgets) ? raw.budgets : {};
  h.budgets = { anthropic: cleanBudget(b.anthropic), openai: cleanBudget(b.openai) };
  return h;
}

/** Nothing changed from the defaults. */
export function harnessIsDefault(h: HarnessSettings): boolean {
  return (
    h.askSystem === null &&
    h.exploreInstructions === null &&
    !Object.keys(h.tools).length &&
    !Object.keys(h.budgets.anthropic).length &&
    !Object.keys(h.budgets.openai).length
  );
}

export function budgetFor(h: HarnessSettings, adapter: AiAdapter): Budget {
  return { ...DEFAULT_BUDGETS[adapter], ...h.budgets[adapter] };
}

/** The tools as the reviewer set them: disabled ones left out, descriptions replaced. */
export function applyToolSettings(tools: readonly AgentTool[], h: HarnessSettings): AgentTool[] {
  return tools
    .filter((t) => h.tools[t.spec.name as ToolName]?.enabled !== false)
    .map((t) => {
      const d = h.tools[t.spec.name as ToolName]?.description;
      return d ? { ...t, spec: { ...t.spec, description: d } } : t;
    });
}

/** The exploration instructions for this run. */
export function exploreText(h: HarnessSettings, vars: { pages: number; maxLines: number; tools: readonly string[] }): string {
  return fillTemplate(h.exploreInstructions ?? DEFAULT_EXPLORE_INSTRUCTIONS, { pages: vars.pages, maxLines: vars.maxLines, tools: vars.tools.join(", ") });
}
