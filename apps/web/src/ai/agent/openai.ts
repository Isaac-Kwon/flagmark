// OpenAI-compatible adapter of the exploration harness (docs/LLM.md A.7): POST {baseUrl}/chat/completions with
// `tools`, streamed like chat() (client.ts: SSE, <think> / reasoning_content split off, servers that ignore
// `stream: true`). The history is append-only: each assistant turn goes back as text + tool_calls (arguments as the
// raw string the server sent, "{}" when unparseable), each result as a `tool` message, a note as a user message after them.
import { AiError, checkConfig, errorFromResponse, networkError, openaiHeaders, readOpenAiStream, splitThink, type OpenAiToolCall } from "../client";
import { fetchFor } from "../transport";
import { SentLog } from "./transcript";
import type { Conversation, ConversationInit, ToolCall, ToolResult, TurnOptions, TurnResult, TurnStop } from "./types";

type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }
  | { role: "tool"; tool_call_id: string; content: string };

/**
 * The first request failed because the server (or model) does not do tool calling, as far as the error tells: the
 * caller then falls back to a one-shot request. Heuristic, as servers word this differently:
 * - HTTP 400 / 422 / 501 whose message mentions tools or functions ("does not support tools", "tool_choice",
 *   "functions are not supported", "unrecognized request argument: tools", …) → true;
 * - otherwise a 400 / 422 is still taken as "tools not supported" (the request differs from a working one-shot
 *   request mainly by its tools) unless the message names another known cause: context length, unknown model,
 *   auth / key, rate limit or quota.
 * Meant for the first turn only; later turns already proved that tools work.
 */
export function toolsUnsupported(e: unknown): boolean {
  if (!(e instanceof AiError) || e.kind !== "http" || e.status === undefined) return false;
  if (![400, 422, 501].includes(e.status)) return false;
  if (/\btools?\b|tool_choice|tool[ _-]?call|function/i.test(e.message)) return true;
  if (e.status === 501) return false;
  return !/context|too long|too many tokens|maximum.*tokens|max_tokens|model.*(not found|does not exist)|unknown model|no such model|api[ _-]?key|unauthori[sz]ed|rate.?limit|quota/i.test(e.message);
}

function stopOf(finish: string | null | undefined, hasCalls: boolean): TurnStop {
  if (finish === "length") return "max_tokens";
  if (finish === "content_filter") return "refusal";
  if (hasCalls || finish === "tool_calls" || finish === "function_call") return hasCalls ? "tool_use" : "other";
  return "end";
}

/** Parse a call's arguments. Unparseable JSON is passed on so the loop answers it with an error result. */
function parseArgs(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return { __invalid_json: raw };
  }
}

export function openOpenAiConversation(init: ConversationInit): Conversation {
  const p = init.provider;
  const tools = init.tools.map((s) => ({ type: "function", function: { name: s.name, description: s.description, parameters: s.schema } }));
  const messages: Message[] = [
    { role: "system", content: init.system },
    { role: "user", content: init.user },
  ];
  const sent = new SentLog(init.system, init.user, init.tools);
  let turns = 0;
  let pending: ToolCall[] = [];

  async function turn(o: TurnOptions): Promise<TurnResult> {
    checkConfig(p);
    if (o.signal?.aborted) throw new AiError("aborted", "Cancelled");
    if (pending.length) throw new Error("addResults() must answer the last turn's tool calls before the next turn");
    turns++;
    const body = {
      model: p.model,
      messages,
      stream: true,
      tools,
      // Tools stay declared when withheld: the history refers to them.
      tool_choice: o.allowTools ? "auto" : "none",
    };
    let res: Response;
    try {
      res = await fetchFor(p)(`${p.baseUrl}/chat/completions`, { method: "POST", headers: openaiHeaders(p), body: JSON.stringify(body), signal: o.signal });
    } catch (e) {
      throw networkError(e);
    }
    if (!res.ok) throw await errorFromResponse(res);

    let text: string;
    let finish: string | null;
    let model: string;
    let usage: TurnResult["usage"];
    let raw: OpenAiToolCall[];
    try {
      if ((res.headers.get("content-type") ?? "").includes("application/json")) {
        // Some servers ignore `stream: true`.
        const j = (await res.json()) as {
          model?: string;
          choices?: Array<{
            message?: {
              content?: string | null;
              reasoning_content?: string;
              reasoning?: string;
              tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string | Record<string, unknown> } }>;
            };
            finish_reason?: string | null;
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const m = j.choices?.[0]?.message;
        const split = splitThink(m?.content ?? "");
        const thinking = m?.reasoning_content || m?.reasoning || split.thinking;
        if (thinking) o.onThinking?.(thinking);
        text = split.answer;
        o.onText?.(text);
        finish = j.choices?.[0]?.finish_reason ?? null;
        model = j.model ?? "";
        usage = j.usage ? { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 } : null;
        raw = (m?.tool_calls ?? []).map((c) => ({
          id: c.id ?? "",
          name: c.function?.name ?? "",
          arguments: typeof c.function?.arguments === "string" ? c.function.arguments : c.function?.arguments ? JSON.stringify(c.function.arguments) : "",
        }));
      } else {
        if (!res.body) throw new AiError("badResponse", "Empty response");
        const r = await readOpenAiStream(res.body, o.onText, o.onThinking);
        ({ text, finish, model, usage } = r);
        raw = r.toolCalls ?? [];
      }
    } catch (e) {
      if (e instanceof AiError) throw e;
      throw networkError(e);
    }

    const toolCalls = raw.map((c, i) => {
      // No arguments at all means none: "{}" (an empty string is not JSON).
      const args = c.arguments.trim() ? c.arguments : "{}";
      const input = parseArgs(args);
      // Some servers re-parse the history's arguments: unparseable ones go back as "{}" (the error result says why).
      const echoed = input && typeof input === "object" && "__invalid_json" in input ? "{}" : args;
      return { id: c.id || `call_${turns}_${i}`, name: c.name, arguments: echoed, input };
    });
    const calls: ToolCall[] = toolCalls.map((c) => ({ id: c.id, name: c.name, input: c.input }));
    if (text || toolCalls.length) {
      messages.push({
        role: "assistant",
        content: text || null,
        ...(toolCalls.length ? { tool_calls: toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.arguments } })) } : {}),
      });
    }
    pending = calls;
    return { text, calls, stop: stopOf(finish, calls.length > 0), model: model || p.model, usage };
  }

  function addResults(results: ToolResult[], note?: string): void {
    for (const r of results) messages.push({ role: "tool", tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
    if (note) messages.push({ role: "user", content: note });
    sent.addResults(pending, results, note);
    pending = [];
  }

  return { tools: init.tools, turn, addResults, transcript: () => sent.text() };
}
