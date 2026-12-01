// Claude adapter of the exploration harness (docs/LLM.md A.7): one Messages API request per turn, streamed through
// the official SDK like chat() (client.ts), with the tools declared on every turn. The history is append-only: the
// assistant content goes back exactly as the API returned it (thinking blocks and their signatures are only valid in
// an unchanged history), except for the one omission the refusal-fallback feature requires (echoContent).
import { AiError, anthropicClient, checkConfig, claudeSupportsFallback, claudeThinksByDefault, mapAnthropicError } from "../client";
import { SentLog } from "./transcript";
import type { Conversation, ConversationInit, ToolCall, ToolResult, ToolSpec, TurnOptions, TurnResult, TurnStop } from "./types";

/** A content block as the API returns it. Kept loose: SDK 1.16's types lag some block types (fallback). */
type Block = { type: string; [k: string]: unknown };
type MessageParam = { role: "user" | "assistant"; content: string | Block[] };

// ---------------------------------------------------------------------------
// Tool definitions

/** Schema keywords strict tool use does not support; dropped from the definition and described in words instead. */
const UNSUPPORTED: Record<string, (v: unknown) => string> = {
  minimum: (v) => `Minimum ${v}.`,
  maximum: (v) => `Maximum ${v}.`,
  exclusiveMinimum: (v) => `Greater than ${v}.`,
  exclusiveMaximum: (v) => `Less than ${v}.`,
  multipleOf: (v) => `Multiple of ${v}.`,
  minLength: (v) => `At least ${v} characters.`,
  maxLength: (v) => `At most ${v} characters.`,
  pattern: (v) => `Matches the regular expression ${v}.`,
};
/** Keywords whose value maps names to schemas (the names themselves are not keywords). */
const SCHEMA_MAPS = new Set(["properties", "patternProperties", "$defs", "definitions"]);
/** Keywords whose value is data, not a schema. */
const DATA = new Set(["enum", "const", "default", "examples", "required"]);

/**
 * A copy of `schema` that strict tool use accepts: unsupported constraints removed and appended to the description of
 * the schema they were on. The original stays intact (the loop validates the input against it client side).
 */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  const notes: string[] = [];
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k in UNSUPPORTED) notes.push(UNSUPPORTED[k](v));
    else if (DATA.has(k)) out[k] = v;
    else if (SCHEMA_MAPS.has(k) && v && typeof v === "object" && !Array.isArray(v))
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([n, s]) => [n, strictSchema(s)]));
    else out[k] = strictSchema(v);
  }
  if (notes.length) out.description = [typeof out.description === "string" ? out.description.trim() : "", ...notes].filter(Boolean).join(" ");
  return out;
}

/**
 * Claude models with strict tool use (structured outputs). Elsewhere the tools go without `strict`; the loop validates
 * every input against its schema anyway.
 */
export function claudeSupportsStrict(model: string): boolean {
  return /^claude-(fable|mythos|opus-5|opus-4-8|opus-4-5|opus-4-1|sonnet-5|haiku-5|haiku-4-5)/.test(model);
}

export function claudeTools(specs: readonly ToolSpec[], strict = true) {
  return specs.map((s) =>
    strict
      ? { name: s.name, description: s.description, input_schema: strictSchema(s.schema), strict: true }
      : { name: s.name, description: s.description, input_schema: s.schema },
  );
}

// ---------------------------------------------------------------------------
// History

/**
 * The assistant content to append. After a mid-output refusal fallback, blocks of the declined attempt other than
 * text (thinking, redacted_thinking, tool_use, anything model-internal) before the last `fallback` block must be
 * omitted; the fallback blocks stay exactly where they are (the API validates the thinking around them by position).
 * Without a fallback block the content is returned unchanged.
 */
export function echoContent(content: readonly Block[]): Block[] {
  let last = -1;
  content.forEach((b, i) => {
    if (b.type === "fallback") last = i;
  });
  if (last < 0) return content.slice();
  return content.filter((b, i) => i >= last || b.type === "text" || b.type === "fallback");
}

const textOf = (content: readonly Block[]) =>
  content
    .filter((b) => b.type === "text")
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("");

/** This turn's reasoning: every thinking block so far, earlier ones in front. */
const thinkingOf = (content: readonly Block[]) =>
  content
    .filter((b) => b.type === "thinking" && typeof b.thinking === "string" && b.thinking)
    .map((b) => b.thinking as string)
    .join("\n\n");

function stopOf(reason: string | null | undefined): TurnStop {
  switch (reason) {
    case "end_turn":
    case "stop_sequence":
      return "end";
    case "tool_use":
      return "tool_use";
    case "max_tokens":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "other";
  }
}

// ---------------------------------------------------------------------------

export function openAnthropicConversation(init: ConversationInit): Conversation {
  const p = init.provider;
  // Same definitions on every turn: the history refers to them, and they lead the prompt-cache prefix.
  const tools = claudeTools(init.tools, claudeSupportsStrict(p.model));
  const messages: MessageParam[] = [{ role: "user", content: init.user }];
  const sent = new SentLog(init.system, init.user, init.tools);
  /** Calls of the last turn, waiting for addResults(). */
  let pending: ToolCall[] = [];

  async function turn(o: TurnOptions): Promise<TurnResult> {
    checkConfig(p);
    if (o.signal?.aborted) throw new AiError("aborted", "Cancelled");
    if (pending.length) throw new Error("addResults() must answer the last turn's tool calls before the next turn");
    const params = {
      model: p.model,
      max_tokens: 32000,
      system: init.system,
      messages: messages.slice(),
      tools,
      // Never "any"/"tool": forced tool use is rejected by Opus 5.5 / Sonnet 5.5 / Fable 5.x.
      tool_choice: o.allowTools ? { type: "auto" } : { type: "none" },
      // Automatic prompt caching: each turn's request extends the previous one.
      cache_control: { type: "ephemeral" },
      ...(o.onThinking && claudeThinksByDefault(p.model) ? { thinking: { type: "adaptive", display: "summarized" } } : {}),
    };
    try {
      const client = await anthropicClient(p);
      const stream = claudeSupportsFallback(p.model)
        ? client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as never, { signal: o.signal })
        : client.messages.stream(params as never, { signal: o.signal });
      if (o.onText || o.onThinking) {
        // The message snapshot gives this turn's text and reasoning across all blocks (text and thinking can be
        // interleaved with tool calls).
        (stream as unknown as { on(ev: "streamEvent", fn: (e: { type: string; delta?: { type?: string } }, snap: { content: Block[] } | undefined) => void): unknown }).on(
          "streamEvent",
          (e, snap) => {
            if (e.type !== "content_block_delta" || !snap) return;
            if (e.delta?.type === "text_delta") o.onText?.(textOf(echoContent(snap.content)));
            else if (e.delta?.type === "thinking_delta") o.onThinking?.(thinkingOf(snap.content));
          },
        );
      }
      const msg = (await stream.finalMessage()) as unknown as {
        content: Block[];
        stop_reason: string | null;
        model: string;
        usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
      };
      const content = echoContent(msg.content);
      if (content.length) messages.push({ role: "assistant", content });
      const calls: ToolCall[] = content
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: String(b.id), name: String(b.name), input: b.input }));
      pending = calls;
      const u = msg.usage;
      return {
        text: textOf(content),
        calls,
        stop: stopOf(msg.stop_reason),
        model: msg.model || p.model,
        usage: u
          ? {
              // All input: uncached, written to the cache and read from it (input_tokens counts only the first).
              input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
              output: u.output_tokens ?? 0,
              ...(typeof u.cache_read_input_tokens === "number" ? { cacheRead: u.cache_read_input_tokens } : {}),
            }
          : null,
      };
    } catch (e) {
      throw await mapAnthropicError(e);
    }
  }

  function addResults(results: ToolResult[], note?: string): void {
    const content: Block[] = results.map((r) => ({
      type: "tool_result",
      tool_use_id: r.id,
      // An empty tool_result text is not accepted everywhere; say so instead.
      content: r.content || "(no output)",
      ...(r.isError ? { is_error: true } : {}),
    }));
    // The note goes after the results in the same message (results first, as the API requires).
    if (note) content.push({ type: "text", text: note });
    if (content.length) messages.push({ role: "user", content });
    sent.addResults(pending, results, note);
    pending = [];
  }

  return { tools: init.tools, turn, addResults, transcript: () => sent.text() };
}
