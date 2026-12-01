// Provider adapters of the exploration harness (src/ai/agent/anthropic.ts, openai.ts). A fake global fetch answers
// with SSE / JSON Responses, so the real SDK streaming path runs without network; request bodies are checked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError, readOpenAiStream } from "../src/ai/client";
import type { AiProvider } from "../src/ai/config";
import { claudeSupportsStrict, claudeTools, echoContent, strictSchema } from "../src/ai/agent/anthropic";
import { openConversation, toolsUnsupported } from "../src/ai/agent/index";
import type { ToolSpec } from "../src/ai/agent/types";

const SEARCH: ToolSpec = {
  name: "search_text",
  description: "Search the PDF text.",
  schema: {
    type: "object",
    properties: { query: { type: "string", description: "Words to find." }, page: { type: "integer", minimum: 1 } },
    required: ["query", "page"],
    additionalProperties: false,
  },
};

const claude = (model = "claude-opus-5-5"): AiProvider => ({
  id: "c1",
  name: "Claude",
  preset: "claude",
  adapter: "anthropic",
  baseUrl: "https://api.anthropic.com",
  model,
  apiKey: "sk-ant-test-0123456789",
  rememberKey: false,
  maxInputChars: 100000,
});

const local: AiProvider = {
  id: "o1",
  name: "Ollama",
  preset: "ollama",
  adapter: "openai",
  baseUrl: "http://localhost:11434/v1",
  model: "qwen3",
  apiKey: "",
  rememberKey: false,
  maxInputChars: 20000,
};

// ---------------------------------------------------------------------------
// Fake transport

let replies: Array<() => Response> = [];
let bodies: Array<Record<string, unknown>> = [];
let urls: string[] = [];
let heads: Headers[] = [];

beforeEach(() => {
  replies = [];
  bodies = [];
  urls = [];
  heads = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    urls.push(req ? req.url : String(input));
    heads.push(new Headers(init?.headers ?? req?.headers));
    const text = typeof init?.body === "string" ? init.body : req ? await req.text() : "";
    bodies.push(text ? JSON.parse(text) : {});
    const next = replies.shift();
    if (!next) throw new Error("unexpected request");
    return next();
  });
});
afterEach(() => vi.unstubAllGlobals());

const enc = new TextEncoder();
function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}
const sseResponse = (chunks: string[]) => () => new Response(streamOf(chunks), { status: 200, headers: { "content-type": "text/event-stream" } });

type B = Record<string, unknown> & { type: string };

/** A Messages API SSE stream that ends with `content`. */
function claudeReply(content: B[], stop: string, opts: { model?: string; usage?: Record<string, number> } = {}) {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const out: string[] = [];
  const usage = opts.usage ?? { input_tokens: 100, output_tokens: 20 };
  out.push(
    ev("message_start", {
      message: { id: "msg_1", type: "message", role: "assistant", model: opts.model ?? "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.input_tokens, output_tokens: 1 } },
    }),
  );
  content.forEach((b, index) => {
    if (b.type === "text") {
      out.push(ev("content_block_start", { index, content_block: { type: "text", text: "" } }));
      const t = b.text as string;
      out.push(ev("content_block_delta", { index, delta: { type: "text_delta", text: t.slice(0, 3) } }));
      out.push(ev("content_block_delta", { index, delta: { type: "text_delta", text: t.slice(3) } }));
    } else if (b.type === "thinking") {
      out.push(ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } }));
      out.push(ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } }));
      out.push(ev("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature } }));
    } else if (b.type === "tool_use") {
      out.push(ev("content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } }));
      out.push(ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } }));
    } else {
      out.push(ev("content_block_start", { index, content_block: b }));
    }
    out.push(ev("content_block_stop", { index }));
  });
  out.push(ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage }));
  out.push(ev("message_stop", {}));
  return sseResponse(out);
}

// ---------------------------------------------------------------------------

describe("Claude adapter", () => {
  const THINK = { type: "thinking", thinking: "I should search for τ.", signature: "c2lnLW9uZQ==/+x" };
  const CALL = { type: "tool_use", id: "toolu_01", name: "search_text", input: { query: "τ", page: 2 } };
  const CALL2 = { type: "tool_use", id: "toolu_02", name: "search_text", input: { query: "sigma", page: 1 } };

  it("runs a tool_use turn then an answer, append-only, with tools declared every turn", async () => {
    replies.push(claudeReply([THINK, { type: "text", text: "Let me look." }, CALL, CALL2], "tool_use", { usage: { input_tokens: 120, output_tokens: 40, cache_read_input_tokens: 0 } }));
    replies.push(claudeReply([{ type: "text", text: "τ is the delay [p.2 L3]." }], "end_turn", { usage: { input_tokens: 30, output_tokens: 12, cache_read_input_tokens: 150 } }));
    const conv = openConversation({ provider: claude(), system: "SYS", user: "What is τ?", tools: [SEARCH] });
    const texts: string[] = [];
    const thoughts: string[] = [];
    const r1 = await conv.turn({ allowTools: true, onText: (t) => texts.push(t), onThinking: (t) => thoughts.push(t) });

    expect(r1.stop).toBe("tool_use");
    expect(r1.text).toBe("Let me look.");
    expect(r1.calls).toEqual([
      { id: "toolu_01", name: "search_text", input: { query: "τ", page: 2 } },
      { id: "toolu_02", name: "search_text", input: { query: "sigma", page: 1 } },
    ]);
    expect(r1.usage).toEqual({ input: 120, output: 40, cacheRead: 0 });
    expect(texts.at(-1)).toBe("Let me look.");
    expect(thoughts.at(-1)).toBe("I should search for τ.");

    const b1 = bodies[0];
    expect(urls[0]).toContain("/v1/messages");
    expect(heads[0].get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(b1.model).toBe("claude-opus-5-5");
    expect(b1.max_tokens).toBe(32000);
    expect(b1.system).toBe("SYS");
    expect(b1.tool_choice).toEqual({ type: "auto" });
    expect(b1.cache_control).toEqual({ type: "ephemeral" });
    expect(b1.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(b1.fallbacks).toBe("default");
    expect(b1.eager_input_streaming).toBeUndefined();
    expect(b1.tools).toEqual([
      {
        name: "search_text",
        description: "Search the PDF text.",
        input_schema: {
          type: "object",
          properties: { query: { type: "string", description: "Words to find." }, page: { type: "integer", description: "Minimum 1." } },
          required: ["query", "page"],
          additionalProperties: false,
        },
        strict: true,
      },
    ]);
    expect(b1.messages).toEqual([{ role: "user", content: "What is τ?" }]);

    conv.addResults(
      [
        { id: "toolu_01", content: "p.2 L3: τ denotes the delay", isError: false },
        { id: "toolu_02", content: "No matches.", isError: true },
      ],
      "Budget used up. Answer now.",
    );
    const r2 = await conv.turn({ allowTools: false, onThinking: () => {} });
    expect(r2).toMatchObject({ stop: "end", text: "τ is the delay [p.2 L3].", calls: [], usage: { input: 180, output: 12, cacheRead: 150 } });

    const b2 = bodies[1];
    expect(b2.tool_choice).toEqual({ type: "none" });
    expect(b2.tools).toEqual(b1.tools);
    expect(b2.cache_control).toEqual({ type: "ephemeral" });
    const msgs = b2.messages as Array<{ role: string; content: unknown }>;
    expect(msgs).toHaveLength(3);
    // Earlier messages are unchanged (append-only); the thinking block comes back byte-identical.
    expect(JSON.stringify(msgs[0])).toBe(JSON.stringify((b1.messages as unknown[])[0]));
    expect(msgs[1].role).toBe("assistant");
    const echoed = msgs[1].content as B[];
    expect(echoed.map((b) => b.type)).toEqual(["thinking", "text", "tool_use", "tool_use"]);
    expect(JSON.stringify(echoed[0])).toBe(JSON.stringify(THINK));
    expect(echoed[2]).toMatchObject(CALL);
    expect(msgs[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_01", content: "p.2 L3: τ denotes the delay" },
        { type: "tool_result", tool_use_id: "toolu_02", content: "No matches.", is_error: true },
        { type: "text", text: "Budget used up. Answer now." },
      ],
    });

    const t = conv.transcript();
    expect(t).toContain("SYS");
    expect(t).toContain("What is τ?");
    expect(t).toContain('[tool result for search_text {"query":"τ","page":2}]\np.2 L3: τ denotes the delay');
    expect(t).toContain("(error)]\nNo matches.");
    expect(t).toContain("[note]\nBudget used up. Answer now.");
    expect(t).not.toContain("Let me look.");
    expect(t).not.toContain("I should search");
    expect(t).not.toContain("sk-ant-test");
  });

  it("uses the plain endpoint without fallbacks / thinking where the model does not take them", async () => {
    replies.push(claudeReply([{ type: "text", text: "Hello there" }], "end_turn"));
    const conv = openConversation({ provider: claude("claude-sonnet-4-6"), system: "S", user: "U", tools: [SEARCH] });
    const r = await conv.turn({ allowTools: true, onThinking: () => {} });
    expect(r.text).toBe("Hello there");
    expect(bodies[0].fallbacks).toBeUndefined();
    expect(bodies[0].thinking).toBeUndefined();
    expect(heads[0].get("anthropic-beta")).toBeNull();
    // No onThinking: no thinking parameter either.
    replies.push(claudeReply([{ type: "text", text: "x" }], "end_turn"));
    const c2 = openConversation({ provider: claude(), system: "S", user: "U", tools: [SEARCH] });
    await c2.turn({ allowTools: true });
    expect(bodies[1].thinking).toBeUndefined();
  });

  it("maps stop reasons and returns a refusal instead of throwing", async () => {
    const cases: Array<[string, string]> = [
      ["end_turn", "end"],
      ["stop_sequence", "end"],
      ["max_tokens", "max_tokens"],
      ["refusal", "refusal"],
      ["pause_turn", "other"],
    ];
    for (const [reason, stop] of cases) {
      replies.push(claudeReply([{ type: "text", text: "partial" }], reason));
      const conv = openConversation({ provider: claude(), system: "S", user: "U", tools: [SEARCH] });
      expect((await conv.turn({ allowTools: true })).stop).toBe(stop);
    }
  });

  it("does not append an empty assistant message", async () => {
    replies.push(claudeReply([], "refusal"));
    replies.push(claudeReply([{ type: "text", text: "ok" }], "end_turn"));
    const conv = openConversation({ provider: claude(), system: "S", user: "U", tools: [SEARCH] });
    const r = await conv.turn({ allowTools: true });
    expect(r).toMatchObject({ stop: "refusal", text: "", calls: [] });
    await conv.turn({ allowTools: true });
    expect(bodies[1].messages).toEqual([{ role: "user", content: "U" }]);
  });

  it("echoes a mid-output fallback turn: drops thinking / tool_use before the last fallback block, keeps it in place", async () => {
    const FB = { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-5" } };
    const early = { type: "tool_use", id: "toolu_early", name: "search_text", input: { query: "a", page: 1 } };
    const late = { type: "tool_use", id: "toolu_late", name: "search_text", input: { query: "b", page: 1 } };
    const THINK2 = { type: "thinking", thinking: "after", signature: "c2lnLXR3bw==" };
    replies.push(claudeReply([THINK, { type: "text", text: "Part one. " }, early, FB, THINK2, { type: "text", text: "Part two." }, late], "tool_use", { model: "claude-opus-5" }));
    replies.push(claudeReply([{ type: "text", text: "done" }], "end_turn"));
    const conv = openConversation({ provider: claude(), system: "S", user: "U", tools: [SEARCH] });
    const r = await conv.turn({ allowTools: true });
    expect(r.model).toBe("claude-opus-5");
    expect(r.calls.map((c) => c.id)).toEqual(["toolu_late"]);
    expect(r.text).toBe("Part one. Part two.");
    conv.addResults([{ id: "toolu_late", content: "hit", isError: false }]);
    await conv.turn({ allowTools: true });
    const echoed = (bodies[1].messages as Array<{ content: B[] }>)[1].content;
    expect(echoed.map((b) => b.type)).toEqual(["text", "fallback", "thinking", "text", "tool_use"]);
    expect(echoed[1]).toEqual(FB);
    expect(JSON.stringify(echoed[2])).toBe(JSON.stringify(THINK2));
    expect((bodies[1].messages as Array<{ content: B[] }>)[2].content).toEqual([{ type: "tool_result", tool_use_id: "toolu_late", content: "hit" }]);
  });

  it("echoContent leaves content without a fallback block unchanged", () => {
    const c = [THINK, CALL];
    expect(echoContent(c)).toEqual(c);
  });

  it("maps HTTP errors to AiError", async () => {
    replies.push(() => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "bad tools" } }), { status: 400, headers: { "content-type": "application/json" } }));
    const conv = openConversation({ provider: claude(), system: "S", user: "U", tools: [SEARCH] });
    const e = await conv.turn({ allowTools: true }).catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e).toMatchObject({ kind: "http", status: 400 });
  });

  it("strict tool definitions only for Claude models with strict tool use", () => {
    for (const m of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-4-5", "claude-fable-5-2", "claude-opus-4-8"]) expect(claudeSupportsStrict(m)).toBe(true);
    for (const m of ["claude-opus-4-6", "claude-sonnet-4-6", "claude-3-5-sonnet"]) expect(claudeSupportsStrict(m)).toBe(false);
    const spec = { name: "t", description: "d", schema: { type: "object", properties: { n: { type: "integer", minimum: 1 } }, required: ["n"], additionalProperties: false } };
    expect(claudeTools([spec], false)).toEqual([{ name: "t", description: "d", input_schema: spec.schema }]);
    expect(claudeTools([spec])[0]).toMatchObject({ strict: true });
  });

  it("strictSchema moves unsupported constraints into descriptions without touching the original", () => {
    const schema = {
      type: "object",
      properties: {
        // A property *named* like a keyword is a property, not a constraint.
        pattern: { type: "string", description: "Regex to find", maxLength: 80, pattern: "^\\S" },
        from: { type: "integer", minimum: 1, maximum: 999, description: "First line." },
        step: { type: "number", exclusiveMinimum: 0, multipleOf: 0.5 },
        mode: { type: "string", enum: ["a", "b"] },
      },
      required: ["pattern", "from", "step", "mode"],
      additionalProperties: false,
    };
    const before = JSON.stringify(schema);
    expect(strictSchema(schema)).toEqual({
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regex to find At most 80 characters. Matches the regular expression ^\\S." },
        from: { type: "integer", description: "First line. Minimum 1. Maximum 999." },
        step: { type: "number", description: "Greater than 0. Multiple of 0.5." },
        mode: { type: "string", enum: ["a", "b"] },
      },
      required: ["pattern", "from", "step", "mode"],
      additionalProperties: false,
    });
    expect(JSON.stringify(schema)).toBe(before);
    expect(SEARCH.schema.properties).toMatchObject({ page: { minimum: 1 } });
  });
});

// ---------------------------------------------------------------------------

const chunk = (o: Record<string, unknown>) => `data: ${JSON.stringify(o)}\n\n`;
const delta = (d: Record<string, unknown>, finish: string | null = null) => chunk({ model: "qwen3", choices: [{ delta: d, finish_reason: finish }] });

describe("OpenAI-compatible adapter", () => {
  it("assembles streamed, fragmented tool_call arguments; history and tool messages keep the wire shape", async () => {
    replies.push(
      sseResponse([
        delta({ content: "Looking" }),
        delta({ tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "search_text", arguments: "" } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '{"query":' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '"τ","page":2}' } }] }),
        delta({ tool_calls: [{ index: 1, id: "call_b", type: "function", function: { name: "search_text", arguments: '{"query":"x","page":1}' } }] }),
        delta({}, "tool_calls"),
        chunk({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 9 } }),
        "data: [DONE]\n\n",
      ]),
    );
    replies.push(sseResponse([delta({ content: "Answer." }, "stop"), "data: [DONE]\n\n"]));
    const conv = openConversation({ provider: local, system: "SYS", user: "Q", tools: [SEARCH] });
    const r = await conv.turn({ allowTools: true });
    expect(r).toMatchObject({ stop: "tool_use", text: "Looking", model: "qwen3", usage: { input: 50, output: 9 } });
    expect(r.calls).toEqual([
      { id: "call_a", name: "search_text", input: { query: "τ", page: 2 } },
      { id: "call_b", name: "search_text", input: { query: "x", page: 1 } },
    ]);
    const b1 = bodies[0];
    expect(urls[0]).toBe("http://localhost:11434/v1/chat/completions");
    expect(b1).toMatchObject({ model: "qwen3", stream: true, tool_choice: "auto" });
    expect(b1.tools).toEqual([{ type: "function", function: { name: "search_text", description: "Search the PDF text.", parameters: SEARCH.schema } }]);
    // The OpenAI path sends the schema as is (no constraint stripping).
    expect((b1.tools as Array<{ function: { parameters: { properties: { page: unknown } } } }>)[0].function.parameters.properties.page).toEqual({ type: "integer", minimum: 1 });
    expect(b1.messages).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "Q" },
    ]);

    conv.addResults(
      [
        { id: "call_a", content: "found", isError: false },
        { id: "call_b", content: "bad page", isError: true },
      ],
      "Answer now.",
    );
    const r2 = await conv.turn({ allowTools: false });
    expect(r2).toMatchObject({ stop: "end", text: "Answer.", calls: [] });
    const b2 = bodies[1];
    expect(b2.tool_choice).toBe("none");
    expect(b2.tools).toEqual(b1.tools);
    expect(b2.messages).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "Q" },
      {
        role: "assistant",
        content: "Looking",
        tool_calls: [
          { id: "call_a", type: "function", function: { name: "search_text", arguments: '{"query":"τ","page":2}' } },
          { id: "call_b", type: "function", function: { name: "search_text", arguments: '{"query":"x","page":1}' } },
        ],
      },
      { role: "tool", tool_call_id: "call_a", content: "found" },
      { role: "tool", tool_call_id: "call_b", content: "Error: bad page" },
      { role: "user", content: "Answer now." },
    ]);
    const t = conv.transcript();
    expect(t).toContain('[tool result for search_text {"query":"τ","page":2}]\nfound');
    expect(t).toContain("[note]\nAnswer now.");
    expect(t).not.toContain("Looking");
  });

  it("takes whole calls in one chunk (object arguments, no ids, indexes restarting at 0), generates ids, flags invalid JSON", async () => {
    replies.push(
      sseResponse([
        delta({ content: "<think>plan</think>\n\n" }),
        delta({ tool_calls: [{ index: 0, function: { name: "search_text", arguments: { query: "a", page: 1 } } }] }),
        delta({ tool_calls: [{ index: 0, function: { name: "search_text", arguments: { query: "b", page: 3 } } }] }),
        delta({ tool_calls: [{ function: { name: "search_text", arguments: "{oops" } }] }),
        delta({}, "stop"),
      ]),
    );
    replies.push(sseResponse([delta({ content: "ok" }, "stop")]));
    const conv = openConversation({ provider: local, system: "S", user: "U", tools: [SEARCH] });
    const thoughts: string[] = [];
    const r = await conv.turn({ allowTools: true, onThinking: (t) => thoughts.push(t) });
    expect(thoughts.at(-1)).toBe("plan");
    expect(r.text).toBe("");
    // finish_reason "stop" with calls present still means tool use.
    expect(r.stop).toBe("tool_use");
    expect(r.calls).toEqual([
      { id: "call_1_0", name: "search_text", input: { query: "a", page: 1 } },
      { id: "call_1_1", name: "search_text", input: { query: "b", page: 3 } },
      { id: "call_1_2", name: "search_text", input: { __invalid_json: "{oops" } },
    ]);
    conv.addResults(r.calls.map((c) => ({ id: c.id, content: "r", isError: false })));
    await conv.turn({ allowTools: true });
    const msgs = bodies[1].messages as Array<Record<string, unknown>>;
    expect(msgs[2]).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "call_1_0", type: "function", function: { name: "search_text", arguments: '{"query":"a","page":1}' } },
        { id: "call_1_1", type: "function", function: { name: "search_text", arguments: '{"query":"b","page":3}' } },
        { id: "call_1_2", type: "function", function: { name: "search_text", arguments: "{}" } }, // unparseable: echoed as {}
      ],
    });
    expect(msgs.slice(3).map((m) => m.tool_call_id)).toEqual(["call_1_0", "call_1_1", "call_1_2"]);
  });

  it("handles a non-streaming JSON response with tool_calls", async () => {
    replies.push(() =>
      Response.json({
        model: "llama3.1",
        choices: [
          {
            message: { content: "", reasoning_content: "why", tool_calls: [{ id: "x1", type: "function", function: { name: "search_text", arguments: '{"query":"q","page":4}' } }] },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      }),
    );
    const conv = openConversation({ provider: local, system: "S", user: "U", tools: [SEARCH] });
    const thoughts: string[] = [];
    const r = await conv.turn({ allowTools: true, onThinking: (t) => thoughts.push(t) });
    expect(r).toEqual({ text: "", calls: [{ id: "x1", name: "search_text", input: { query: "q", page: 4 } }], stop: "tool_use", model: "llama3.1", usage: { input: 7, output: 3 } });
    expect(thoughts).toEqual(["why"]);
  });

  it("maps finish reasons", async () => {
    const cases: Array<[string, string]> = [
      ["stop", "end"],
      ["length", "max_tokens"],
      ["content_filter", "refusal"],
    ];
    for (const [finish, stop] of cases) {
      replies.push(sseResponse([delta({ content: "t" }, finish)]));
      const conv = openConversation({ provider: local, system: "S", user: "U", tools: [SEARCH] });
      expect((await conv.turn({ allowTools: true })).stop).toBe(stop);
    }
  });

  it("toolsUnsupported recognises servers without tool calling", async () => {
    replies.push(() => Response.json({ error: { message: "registry.ollama.ai/library/gemma2:latest does not support tools" } }, { status: 400 }));
    const conv = openConversation({ provider: local, system: "S", user: "U", tools: [SEARCH] });
    const e = await conv.turn({ allowTools: true }).catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(toolsUnsupported(e)).toBe(true);
    expect(toolsUnsupported(new AiError("http", "422: Unrecognized request argument supplied: tool_choice", 422))).toBe(true);
    expect(toolsUnsupported(new AiError("http", "501: function calling not implemented", 501))).toBe(true);
    expect(toolsUnsupported(new AiError("http", "400: Bad Request", 400))).toBe(true);
    expect(toolsUnsupported(new AiError("http", "400: maximum context length is 8192 tokens", 400))).toBe(false);
    expect(toolsUnsupported(new AiError("http", "404: model not found", 404))).toBe(false);
    expect(toolsUnsupported(new AiError("http", "501: Not Implemented", 501))).toBe(false);
    expect(toolsUnsupported(new AiError("auth", "401: tools", 401))).toBe(false);
    expect(toolsUnsupported(new AiError("network", "Failed to fetch"))).toBe(false);
    expect(toolsUnsupported(new Error("tools"))).toBe(false);
  });
});

describe("readOpenAiStream tool calls", () => {
  it("leaves the result without toolCalls when none were streamed", async () => {
    const r = await readOpenAiStream(streamOf([delta({ content: "hi" }, "stop")]));
    expect("toolCalls" in r).toBe(false);
  });
  it("keeps one call when a server repeats the id and name on every fragment", async () => {
    const r = await readOpenAiStream(
      streamOf([
        delta({ tool_calls: [{ index: 0, id: "c", function: { name: "search_text", arguments: '{"query":' } }] }),
        delta({ tool_calls: [{ index: 0, id: "c", function: { name: "search_text", arguments: '"a","page":1}' } }] }),
      ]),
    );
    expect(r.toolCalls).toEqual([{ id: "c", name: "search_text", arguments: '{"query":"a","page":1}' }]);
  });
});
