// The exploration loop (docs/LLM.md A.7): model turn → run the tool calls locally → append the results → next turn,
// until the model answers. Provider-neutral (talks to a Conversation) and DOM-free, so it is unit tested with a
// scripted fake conversation (test/ai-agent-loop.test.ts).
//
// What the harness guarantees, whatever the model does:
// - every call of a turn gets exactly one result, in one message (unknown tool, invalid input, too many calls and
//   repeated calls are answered, never dropped);
// - the reading budget (lines of document text) and the number of tool turns are bounded; when either runs out the
//   model is told so in the same message as the last results and must answer on the next turn (tools withheld);
// - the answer is the text of the final turn; text the model wrote before its calls goes to the reasoning stream;
// - a refusal, a cut-off tool call or a turn with neither text nor calls ends the run with an AiError.
import { AiError } from "../client";
import type { AgentStep, AgentTool, Budget, Conversation, Shown, ToolCall, ToolOutput, ToolResult, TurnUsage } from "./types";

export const DEFAULT_BUDGET: Budget = { maxToolTurns: 8, maxLines: 1200, maxCallsPerTurn: 6 };
/** Local models: short context windows (Ollama's default silently truncates) and weaker tool use. */
export const LOCAL_BUDGET: Budget = { maxToolTurns: 5, maxLines: 300, maxCallsPerTurn: 4 };

/** Told to the model with the last tool results when a budget ran out. English, part of the prompt. */
export const BUDGET_NOTE =
  "The reading budget for this question is used up: no more tool calls. Answer now from what you have read, cite it, and say what you could not check.";
/** Told when the model called tools on a turn where they were withheld. */
export const NO_TOOLS_NOTE = "Tools are no longer available. Answer now from what you have read.";

export interface AgentRun {
  conv: Conversation;
  tools: readonly AgentTool[];
  budget?: Budget;
  signal?: AbortSignal;
  /** Text of the current turn so far (it becomes the answer if the turn makes no calls). */
  onText?: (text: string) => void;
  /** Reasoning of all turns so far. */
  onThinking?: (text: string) => void;
  /** Steps so far (a new array each time). */
  onSteps?: (steps: AgentStep[]) => void;
  /** Usage of one finished turn. */
  onUsage?: (u: TurnUsage, model: string) => void;
  /** Called after each turn with the conversation's transcript (what has been sent). */
  onSent?: (transcript: string) => void;
}

export interface AgentResult {
  /** The final answer. */
  text: string;
  /** "max_tokens": the answer was cut off at the output limit. */
  stop: "end" | "max_tokens";
  steps: AgentStep[];
  /** Every document range a tool result showed (evidence for citations). */
  shown: Shown[];
  /** Model turns run. */
  turns: number;
  /** A budget ran out and the model was made to answer. */
  budgetHit: boolean;
  model: string;
}

// ---------------------------------------------------------------------------
// Input validation (the subset of JSON Schema the tools use)

type Prop = { type?: string; enum?: unknown[]; minimum?: number; maximum?: number };

/** Null when `input` fits `schema`; else a message for the model. */
export function validateInput(schema: Record<string, unknown>, input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "Arguments must be a JSON object.";
  const props = (schema.properties ?? {}) as Record<string, Prop>;
  const required = (schema.required ?? []) as string[];
  const obj = input as Record<string, unknown>;
  for (const k of required) if (!(k in obj)) return `Missing argument "${k}".`;
  for (const [k, v] of Object.entries(obj)) {
    const p = props[k];
    if (!p) return `Unknown argument "${k}". Arguments: ${Object.keys(props).join(", ") || "none"}.`;
    switch (p.type) {
      case "string":
        if (typeof v !== "string") return `"${k}" must be a string.`;
        break;
      case "integer":
        if (typeof v !== "number" || !Number.isInteger(v)) return `"${k}" must be an integer.`;
        break;
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) return `"${k}" must be a number.`;
        break;
      case "boolean":
        if (typeof v !== "boolean") return `"${k}" must be true or false.`;
        break;
    }
    if (p.enum && !p.enum.includes(v)) return `"${k}" must be one of ${p.enum.map((e) => JSON.stringify(e)).join(", ")}.`;
    if (typeof v === "number" && typeof p.minimum === "number" && v < p.minimum) return `"${k}" must be at least ${p.minimum}.`;
    if (typeof v === "number" && typeof p.maximum === "number" && v > p.maximum) return `"${k}" must be at most ${p.maximum}.`;
  }
  return null;
}

/** Key of a call for spotting repeats: name + arguments with sorted keys and trimmed, case-folded strings. */
export function callKey(name: string, input: Record<string, unknown>): string {
  const norm = Object.keys(input)
    .sort()
    .map((k) => {
      const v = input[k];
      return [k, typeof v === "string" ? v.trim().toLowerCase() : v];
    });
  return `${name}:${JSON.stringify(norm)}`;
}

const join = (a: string, b: string) => (a && b ? `${a}\n\n${b}` : a || b);

const shownLines = (s: readonly Shown[] | undefined) => (s ?? []).reduce((n, r) => n + Math.max(0, r.to - r.from + 1), 0);

// ---------------------------------------------------------------------------

export async function runAgent(run: AgentRun): Promise<AgentResult> {
  const { conv } = run;
  const budget = run.budget ?? DEFAULT_BUDGET;
  const byName = new Map(run.tools.map((t) => [t.spec.name, t]));
  const steps: AgentStep[] = [];
  const shown: Shown[] = [];
  const seen = new Map<string, number>(); // call key → turn it was first answered in
  let linesLeft = budget.maxLines;
  let toolTurns = 0;
  let turns = 0;
  let budgetHit = false;
  /** Tools withheld: the next turn must answer. */
  let mustAnswer = budget.maxToolTurns <= 0;
  /** The model called tools although they were withheld: one more turn, then give up. */
  let ignoredWithheld = 0;
  let thinkingDone = "";
  let model = "";

  const aborted = () => {
    if (run.signal?.aborted) throw new AiError("aborted", "Cancelled");
  };

  for (;;) {
    aborted();
    turns++;
    let turnThinking = "";
    const r = await conv.turn({
      allowTools: !mustAnswer,
      signal: run.signal,
      onText: run.onText,
      onThinking: run.onThinking
        ? (t) => {
            turnThinking = t;
            run.onThinking!(join(thinkingDone, t));
          }
        : undefined,
    }).catch((e) => {
      throw e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
    });
    model = r.model || model;
    if (r.usage) run.onUsage?.(r.usage, r.model);
    run.onSent?.(conv.transcript());
    if (r.stop === "refusal") throw new AiError("refusal", "The model declined this request.");

    if (!r.calls.length) {
      if (!r.text.trim()) throw new AiError("badResponse", r.stop === "max_tokens" ? "The answer was cut off before it began." : "The model returned no answer.");
      return { text: r.text, stop: r.stop === "max_tokens" ? "max_tokens" : "end", steps, shown, turns, budgetHit, model };
    }
    // A call cut off at the output limit may have truncated arguments: never run it.
    if (r.stop === "max_tokens") throw new AiError("badResponse", "The model's tool call was cut off.");

    if (mustAnswer) {
      // Tools were withheld but the server let the model call them anyway (some OpenAI-compatible servers ignore
      // tool_choice "none"). Text alongside the calls is the answer; otherwise ask once more, then give up.
      if (r.text.trim()) return { text: r.text, stop: "end", steps, shown, turns, budgetHit, model };
      if (ignoredWithheld++ >= 1) throw new AiError("badResponse", "The model kept calling tools instead of answering.");
      conv.addResults(
        r.calls.map((c) => ({ id: c.id, content: NO_TOOLS_NOTE, isError: true })),
        NO_TOOLS_NOTE,
      );
      continue;
    }

    toolTurns++;
    const results: ToolResult[] = [];
    for (let i = 0; i < r.calls.length; i++) {
      aborted();
      const c = r.calls[i];
      const { result, step } = await answerCall(c, i, turns);
      results.push(result);
      steps.push(step);
      run.onSteps?.(steps.slice());
    }
    // This turn's reasoning stays in front of later turns'. Text the model wrote before its calls ("Let me look up
    // Eq. 3") is progress, not the answer: it goes with the reasoning so the card still shows it.
    thinkingDone = join(join(thinkingDone, turnThinking), r.text.trim());
    if (thinkingDone) run.onThinking?.(thinkingDone);
    run.onText?.("");

    let note: string | undefined;
    if (toolTurns >= budget.maxToolTurns || linesLeft <= 0) {
      budgetHit = true;
      mustAnswer = true;
      note = BUDGET_NOTE;
    }
    conv.addResults(results, note);
  }

  async function answerCall(c: ToolCall, index: number, turn: number): Promise<{ result: ToolResult; step: AgentStep }> {
    const input = (typeof c.input === "object" && c.input !== null && !Array.isArray(c.input) ? c.input : {}) as Record<string, unknown>;
    const fail = (msg: string, repeated = false): { result: ToolResult; step: AgentStep } => ({
      result: { id: c.id, content: msg, isError: true },
      step: { turn, tool: c.name, input, isError: true, repeated, error: msg },
    });
    if (index >= budget.maxCallsPerTurn) return fail(`Too many tool calls in one turn (at most ${budget.maxCallsPerTurn}). Call it again in your next turn if you still need it.`);
    const tool = byName.get(c.name);
    if (!tool) return fail(`Unknown tool "${c.name}". Tools: ${[...byName.keys()].join(", ")}.`);
    const invalid = validateInput(tool.spec.schema, c.input);
    if (invalid) return fail(`Invalid arguments for ${c.name}: ${invalid}`);
    const key = callKey(c.name, input);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      return {
        result: { id: c.id, content: `Same call as in turn ${earlier}; its result is above. Use what it returned, or call a tool with different arguments.`, isError: false },
        step: { turn, tool: c.name, input, isError: false, repeated: true },
      };
    }
    let out: ToolOutput;
    try {
      out = await tool.run(input, { signal: run.signal, linesLeft: Math.max(0, linesLeft) });
    } catch (e) {
      if (run.signal?.aborted) throw new AiError("aborted", "Cancelled");
      return fail(`${c.name} failed: ${String((e as Error)?.message ?? e)}`);
    }
    if (!out.isError) seen.set(key, turn);
    linesLeft -= out.cost ?? shownLines(out.shown);
    if (out.shown) shown.push(...out.shown);
    return {
      result: { id: c.id, content: out.content, isError: !!out.isError },
      step: {
        turn,
        tool: c.name,
        input,
        isError: !!out.isError,
        repeated: false,
        ...(out.isError ? { error: out.content.slice(0, 200) } : {}),
        ...(out.hits !== undefined ? { hits: out.hits } : {}),
        ...(out.shown?.length ? { shown: out.shown } : {}),
      },
    };
  }
}
