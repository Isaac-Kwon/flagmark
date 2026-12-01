// Contracts of the document-exploration harness (docs/LLM.md A.7). The model gets a few read-only tools over the
// open PDF's text (search, read lines, outline, find a label); the loop (loop.ts) runs them in the window that owns
// the job and feeds the results back until the model answers. Provider adapters (anthropic.ts, openai.ts) turn the
// provider-neutral turn below into each API's wire format and keep the conversation append-only.
import type { AiProvider } from "../config";

/** A tool the model may call. `schema` is a JSON Schema object: additionalProperties false, every property required. */
export interface ToolSpec {
  name: string;
  /** Part of the prompt: what the tool does, what it returns, when to use it. English. */
  description: string;
  schema: Record<string, unknown>;
}

export interface ToolCall {
  /** Provider's call id (tool_use id / tool_call id); generated when a server sends none. */
  id: string;
  name: string;
  /** Parsed arguments as the model sent them; unvalidated (the loop validates against the spec). */
  input: unknown;
}

export interface ToolResult {
  /** Id of the call this answers. */
  id: string;
  content: string;
  isError: boolean;
}

export type TurnStop = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface TurnUsage {
  /** All input tokens of the turn, cached or not. */
  input: number;
  output: number;
  /** Prompt-cache reads (Claude), included in `input`. */
  cacheRead?: number;
}

export interface TurnResult {
  /** Text of this turn's answer (reasoning split off). */
  text: string;
  /** Tool calls of this turn, in order. Empty when the model answered. */
  calls: ToolCall[];
  stop: TurnStop;
  /** Model that answered (Claude may switch to a fallback model). */
  model: string;
  usage: TurnUsage | null;
}

export interface TurnOptions {
  /** false: the tools stay declared (the history refers to them) but the model may not call them (tool_choice none). */
  allowTools: boolean;
  signal?: AbortSignal;
  /** This turn's answer text so far. */
  onText?: (text: string) => void;
  /** This turn's reasoning so far (Claude: summary; local reasoning models: their <think> text). */
  onThinking?: (text: string) => void;
}

/**
 * One conversation with one provider. Append-only: nothing already sent is edited or removed (Claude's thinking
 * blocks are only valid in an unchanged history), every turn's content is kept as the provider returned it.
 * Errors are thrown as AiError (client.ts), like chat().
 */
export interface Conversation {
  readonly tools: readonly ToolSpec[];
  /** Runs one model turn on the history so far and appends the model's reply to it. */
  turn(o: TurnOptions): Promise<TurnResult>;
  /**
   * Answers every call of the last turn, in one message, optionally followed by a note to the model (e.g. "the
   * reading budget is used up; answer now"). Must be called after a turn that returned calls, before the next turn.
   */
  addResults(results: ToolResult[], note?: string): void;
  /** Everything sent to the provider so far, as readable text (the card's "what was sent"). */
  transcript(): string;
}

export interface ConversationInit {
  provider: AiProvider;
  system: string;
  /** First user message. */
  user: string;
  tools: ToolSpec[];
}

// ---------------------------------------------------------------------------
// Tools as the loop runs them

/** Lines of the PDF a tool result showed the model (1-based, inclusive): the evidence citations are checked against. */
export interface Shown {
  page: number;
  from: number;
  to: number;
}

export interface ToolContext {
  signal?: AbortSignal;
  /** Lines of document text still allowed in tool results (the reading budget). Tools cut their output to it. */
  linesLeft: number;
}

export interface ToolOutput {
  /** What the model gets. Errors say what was wrong and how to call the tool instead. */
  content: string;
  isError?: boolean;
  /** Document lines this result shows. */
  shown?: Shown[];
  /** Lines of document text in `content`, charged to the reading budget (default: lines covered by `shown`). */
  cost?: number;
  /** Number of matches (search tools), for the step log. */
  hits?: number;
}

export interface AgentTool {
  spec: ToolSpec;
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput>;
}

/** One tool call as the job card lists it ("🔍 “τ” → 4 hits · 📄 p.3 L1–40"). Plain JSON. */
export interface AgentStep {
  /** 1-based model turn the call came from. */
  turn: number;
  tool: string;
  input: Record<string, unknown>;
  isError: boolean;
  /** Same call as an earlier one: answered with a pointer to the earlier result. */
  repeated: boolean;
  /** Short error text (invalid input, unknown tool, budget) for the card. */
  error?: string;
  hits?: number;
  shown?: Shown[];
}

export interface Budget {
  /** Model turns that may call tools; the next turn must answer. */
  maxToolTurns: number;
  /** Lines of document text across all tool results. */
  maxLines: number;
  /** Calls answered per turn; extra calls get an error result. */
  maxCallsPerTurn: number;
}
