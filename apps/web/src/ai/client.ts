// One chat call over both adapters (docs/LLM.md A.1): Claude via the official SDK (lazy chunk), and any
// OpenAI-compatible /chat/completions server via fetch + SSE. Streaming, cancel (AbortSignal), errors classified
// for the UI (auth / network-or-CORS / http / refusal / aborted).
import type { AiProvider } from "./config";
import { redactSecrets } from "./config";
import { fetchFor, keyForRequest, viaShell } from "./transport";
import { hasKey, knownSecrets } from "./store";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface JsonSpec {
  name: string;
  /** JSON Schema of the expected object (additionalProperties: false, every property required). */
  schema: Record<string, unknown>;
}

export interface ChatRequest {
  provider: AiProvider;
  system: string;
  messages: ChatMessage[];
  /** Claude reasoning effort where the model supports it. */
  effort?: "low" | "medium" | "high";
  /** Ask for a JSON object matching the schema (structured outputs where supported, else instructed). */
  json?: JsonSpec;
  signal?: AbortSignal;
  /** Called with the whole text received so far. */
  onText?: (text: string) => void;
  /**
   * Called with the model's reasoning received so far, where the provider exposes it: Claude's reasoning summary
   * (the raw chain of thought is never returned), `reasoning_content` / `reasoning` deltas or a leading
   * <think>…</think> block from OpenAI-compatible servers (DeepSeek-R1, Qwen3 and similar local models).
   */
  onThinking?: (text: string) => void;
}

export type StopKind = "end" | "max_tokens" | "refusal" | "other";

export interface ChatResult {
  text: string;
  stop: StopKind;
  /** Model that answered (Claude may switch to a fallback model on a refusal). */
  model: string;
  usage: { input: number; output: number } | null;
}

export type AiErrorKind = "config" | "auth" | "network" | "http" | "refusal" | "aborted" | "badResponse";

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** Mask every known API key in a message (errors, transcripts). */
export const clean = (m: string) => redactSecrets(m, knownSecrets());

export function isAbort(e: unknown): boolean {
  return (e instanceof AiError && e.kind === "aborted") || (e instanceof DOMException && e.name === "AbortError") || (e as Error)?.name === "AbortError";
}

// ---------------------------------------------------------------------------
// Claude

/** Claude models that take `output_config.effort` and structured outputs. */
export function claudeSupportsEffort(model: string): boolean {
  return /^claude-(opus-5|opus-4-[6-9]|sonnet-5|sonnet-4-6|fable|mythos|haiku-5)/.test(model);
}

/** Claude models where the server-side refusal fallback (`fallbacks: "default"`) is offered. */
export function claudeSupportsFallback(model: string): boolean {
  return /^claude-(opus-5-5|opus-5|fable-5-1|fable-5-2|sonnet-5-5)$/.test(model);
}

/**
 * Claude models that think by default (adaptive): asking for a readable summary of that reasoning costs nothing
 * extra. Older models are left alone (turning thinking on there would change cost and behaviour).
 */
export function claudeThinksByDefault(model: string): boolean {
  return /^claude-(opus-5|sonnet-5|haiku-5|fable|mythos)/.test(model);
}

/**
 * Split a leading <think>…</think> block (reasoning models served over OpenAI-compatible APIs) from the answer.
 * An unclosed block (still streaming) is all reasoning so far.
 */
export function splitThink(text: string): { thinking: string; answer: string } {
  const m = /^\s*<think>/.exec(text);
  if (!m) return { thinking: "", answer: text };
  const rest = text.slice(m[0].length);
  const end = rest.indexOf("</think>");
  if (end < 0) return { thinking: rest.trim(), answer: "" };
  return { thinking: rest.slice(0, end).trim(), answer: rest.slice(end + "</think>".length).replace(/^\s+/, "") };
}

type AnthropicModule = typeof import("@anthropic-ai/sdk");
let sdk: Promise<AnthropicModule> | null = null;
const loadSdk = () => (sdk ??= import("@anthropic-ai/sdk"));

export async function anthropicClient(p: AiProvider) {
  const { default: Anthropic } = await loadSdk();
  return new Anthropic({
    apiKey: keyForRequest(p),
    baseURL: p.baseUrl,
    dangerouslyAllowBrowser: true,
    fetch: fetchFor(p),
    maxRetries: 1,
  });
}

export async function mapAnthropicError(e: unknown): Promise<AiError> {
  if (e instanceof AiError) return e;
  const { default: Anthropic } = await loadSdk();
  if (e instanceof Anthropic.APIUserAbortError || isAbort(e)) return new AiError("aborted", "Cancelled");
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError("auth", clean(e.message), e.status);
  if (e instanceof Anthropic.APIConnectionError) return new AiError("network", clean(e.message));
  if (e instanceof Anthropic.APIError) return new AiError("http", clean(e.message), typeof e.status === "number" ? e.status : undefined);
  return new AiError("network", clean(String((e as Error)?.message ?? e)));
}

async function chatAnthropic(req: ChatRequest): Promise<ChatResult> {
  const p = req.provider;
  const client = await anthropicClient(p);
  const effortOk = claudeSupportsEffort(p.model);
  const outputConfig: Record<string, unknown> = {};
  if (effortOk && req.effort) outputConfig.effort = req.effort;
  if (effortOk && req.json) outputConfig.format = { type: "json_schema", schema: req.json.schema };
  const params = {
    model: p.model,
    max_tokens: 32000,
    system: req.system,
    messages: req.messages,
    ...(req.onThinking && claudeThinksByDefault(p.model) ? { thinking: { type: "adaptive", display: "summarized" } } : {}),
    ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
  };
  try {
    // Refusal fallback (server side) on the models that offer it: another model continues instead of a bare refusal.
    const stream = claudeSupportsFallback(p.model)
      ? client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as never, { signal: req.signal })
      : client.messages.stream(params as never, { signal: req.signal });
    if (req.onText) {
      const cb = req.onText;
      (stream as { on(ev: "text", fn: (delta: string, snapshot: string) => void): unknown }).on("text", (_d, snapshot) => cb(snapshot));
    }
    if (req.onThinking) {
      // The snapshot is per thinking block: keep earlier blocks (interleaved thinking) in front of the current one.
      const cb = req.onThinking;
      let done = "";
      let cur = "";
      const s = stream as { on(ev: string, fn: (...a: never[]) => void): unknown };
      s.on("thinking", ((_d: string, snapshot: string) => {
        cur = snapshot;
        cb(done + cur);
      }) as never);
      s.on("contentBlock", ((b: { type: string }) => {
        if (b.type === "thinking" && cur) {
          done += cur + "\n\n";
          cur = "";
        }
      }) as never);
    }
    const msg = (await stream.finalMessage()) as {
      content: Array<{ type: string; text?: string }>;
      stop_reason: string | null;
      model: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    const stop: StopKind = msg.stop_reason === "end_turn" || msg.stop_reason === "stop_sequence" ? "end" : msg.stop_reason === "max_tokens" ? "max_tokens" : msg.stop_reason === "refusal" ? "refusal" : "other";
    if (stop === "refusal") throw new AiError("refusal", "The model declined this request.");
    return { text, stop, model: msg.model, usage: msg.usage ? { input: msg.usage.input_tokens ?? 0, output: msg.usage.output_tokens ?? 0 } : null };
  } catch (e) {
    throw await mapAnthropicError(e);
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible

export function openaiHeaders(p: AiProvider): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream, application/json" };
  if (hasKey(p)) h.Authorization = `Bearer ${keyForRequest(p)}`;
  return h;
}

export async function errorFromResponse(res: Response): Promise<AiError> {
  let detail = `${res.status} ${res.statusText}`.trim();
  try {
    const body = await res.text();
    try {
      const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
      const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
      if (m) detail = `${res.status}: ${m}`;
    } catch {
      if (body.trim()) detail = `${res.status}: ${body.trim().slice(0, 300)}`;
    }
  } catch {
    /* body unreadable */
  }
  const kind: AiErrorKind = res.status === 401 || res.status === 403 ? "auth" : "http";
  return new AiError(kind, clean(detail), res.status);
}

/** fetch() itself failed: offline, wrong address, or (in a browser) CORS / mixed content / local-network block. */
export function networkError(e: unknown): AiError {
  if (isAbort(e)) return new AiError("aborted", "Cancelled");
  return new AiError("network", clean(String((e as Error)?.message ?? e)));
}

/** A tool call as an OpenAI-compatible server sent it. `id` is "" when the server sent none. */
export interface OpenAiToolCall {
  id: string;
  name: string;
  /** JSON text of the arguments, unparsed (objects some servers send are stringified). */
  arguments: string;
}

/** One `delta.tool_calls[]` entry (or a whole call from servers that send it in one chunk). */
type ToolCallDelta = {
  index?: number;
  id?: string | null;
  type?: string;
  function?: { name?: string | null; arguments?: string | Record<string, unknown> | null };
};

const isCompleteJson = (s: string) => {
  if (!s.trim()) return false;
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

/**
 * Parse an SSE stream of chat.completion.chunk objects. Exported for tests. `toolCalls` is set only when the stream
 * carried tool calls (`delta.tool_calls`, assembled by index; arguments arrive as string fragments).
 */
export async function readOpenAiStream(
  body: ReadableStream<Uint8Array>,
  onText?: (t: string) => void,
  onThinking?: (t: string) => void,
): Promise<{ text: string; finish: string | null; model: string; usage: ChatResult["usage"]; reasoning: string; toolCalls?: OpenAiToolCall[] }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let finish: string | null = null;
  let model = "";
  let usage: ChatResult["usage"] = null;
  /** Reasoning from reasoning_content / reasoning deltas. */
  let reasoning = "";
  /** Raw content (may start with a <think> block, split off before it is shown or returned). */
  let raw = "";
  const calls: OpenAiToolCall[] = [];
  /** Stream index → position in `calls`. */
  const slotOf = new Map<number, number>();
  const addToolDelta = (d: ToolCallDelta, pos: number) => {
    if (!d || typeof d !== "object") return;
    const fn = d.function ?? {};
    const idx = typeof d.index === "number" ? d.index : pos;
    const at = slotOf.get(idx);
    const cur = at === undefined ? undefined : calls[at];
    // A new call at an index already in use: some servers (Ollama) send each whole call in its own chunk and number
    // every chunk's calls from 0. Recognised by a different id, or (no id) a name after complete arguments.
    const fresh = !cur || (!!d.id && !!cur.id && d.id !== cur.id) || (!d.id && !!fn.name && !!cur.name && isCompleteJson(cur.arguments));
    let call = cur;
    if (fresh || !call) {
      call = { id: "", name: "", arguments: "" };
      slotOf.set(idx, calls.push(call) - 1);
    }
    if (d.id) call.id = d.id;
    // Names come whole (some servers repeat them on every chunk): set, never append.
    if (fn.name && !call.name) call.name = fn.name;
    if (typeof fn.arguments === "string") call.arguments += fn.arguments;
    else if (fn.arguments && typeof fn.arguments === "object") call.arguments = JSON.stringify(fn.arguments);
  };
  const result = () => ({ text, finish, model, usage, reasoning: reasoning || splitThink(raw).thinking, ...(calls.length ? { toolCalls: calls } : {}) });
  const emit = () => {
    const s = splitThink(raw);
    text = s.answer;
    const th = reasoning || s.thinking;
    if (th) onThinking?.(th);
    onText?.(text);
  };
  const handle = (line: string): boolean => {
    const l = line.trim();
    if (!l.startsWith("data:")) return false;
    const data = l.slice(5).trim();
    if (data === "[DONE]") return true;
    let j: {
      model?: string;
      choices?: Array<{
        delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: ToolCallDelta[] | null };
        finish_reason?: string | null;
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
      error?: { message?: string } | string;
    };
    try {
      j = JSON.parse(data);
    } catch {
      return false;
    }
    if (j.error) throw new AiError("http", clean(typeof j.error === "string" ? j.error : (j.error.message ?? "Error")));
    if (j.model) model = j.model;
    const c = j.choices?.[0];
    const r = c?.delta?.reasoning_content ?? c?.delta?.reasoning;
    if (typeof r === "string" && r) {
      reasoning += r;
      emit();
    }
    if (c?.delta?.content) {
      raw += c.delta.content;
      emit();
    }
    const tcs = c?.delta?.tool_calls;
    if (Array.isArray(tcs)) tcs.forEach(addToolDelta);
    if (c?.finish_reason) finish = c.finish_reason;
    if (j.usage) usage = { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 };
    return false;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (handle(line)) {
        void reader.cancel().catch(() => {});
        return result();
      }
    }
  }
  buf += dec.decode();
  if (buf) handle(buf);
  return result();
}

async function chatOpenAi(req: ChatRequest, withFormat = true): Promise<ChatResult> {
  const p = req.provider;
  const doFetch = fetchFor(p);
  const system = req.json && !withFormat ? `${req.system}\n\nRespond with one JSON object only, no prose and no code fence.` : req.system;
  const body: Record<string, unknown> = {
    model: p.model,
    messages: [{ role: "system", content: system }, ...req.messages],
    stream: true,
  };
  if (req.json && withFormat) body.response_format = { type: "json_schema", json_schema: { name: req.json.name, strict: true, schema: req.json.schema } };
  let res: Response;
  try {
    res = await doFetch(`${p.baseUrl}/chat/completions`, { method: "POST", headers: openaiHeaders(p), body: JSON.stringify(body), signal: req.signal });
  } catch (e) {
    throw networkError(e);
  }
  if (!res.ok) {
    // Servers without json_schema support reject the request: retry once with an instruction instead.
    if (req.json && withFormat && (res.status === 400 || res.status === 422)) {
      void res.body?.cancel().catch(() => {});
      return chatOpenAi(req, false);
    }
    throw await errorFromResponse(res);
  }
  try {
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      // Some servers ignore `stream: true`.
      const j = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string; reasoning_content?: string; reasoning?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const msg = j.choices?.[0]?.message;
      const split = splitThink(msg?.content ?? "");
      const text = split.answer;
      const thinking = msg?.reasoning_content || msg?.reasoning || split.thinking;
      if (thinking) req.onThinking?.(thinking);
      req.onText?.(text);
      const finish = j.choices?.[0]?.finish_reason ?? null;
      return { text, stop: finish === "length" ? "max_tokens" : "end", model: j.model ?? p.model, usage: j.usage ? { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0 } : null };
    }
    if (!res.body) throw new AiError("badResponse", "Empty response");
    const r = await readOpenAiStream(res.body, req.onText, req.onThinking);
    const stop: StopKind = r.finish === "length" ? "max_tokens" : r.finish === "content_filter" ? "refusal" : "end";
    if (stop === "refusal") throw new AiError("refusal", "The model declined this request.");
    return { text: r.text, stop, model: r.model || p.model, usage: r.usage };
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw networkError(e);
  }
}

// ---------------------------------------------------------------------------

/** Throws AiError("config") when the provider cannot serve requests. */
export function checkConfig(p: AiProvider): void {
  if (!p.baseUrl) throw new AiError("config", "No server address");
  if (!p.model) throw new AiError("config", "No model selected");
  if (p.adapter === "anthropic" && !hasKey(p)) throw new AiError("config", "No API key");
}

/** One chat request. Throws AiError. */
export async function chat(req: ChatRequest): Promise<ChatResult> {
  checkConfig(req.provider);
  if (req.signal?.aborted) throw new AiError("aborted", "Cancelled");
  return req.provider.adapter === "anthropic" ? chatAnthropic(req) : chatOpenAi(req);
}

/** Model ids offered by the provider (also the connection test). Throws AiError. */
export async function listModels(p: AiProvider, signal?: AbortSignal): Promise<string[]> {
  if (!p.baseUrl) throw new AiError("config", "No server address");
  if (p.adapter === "anthropic") {
    if (!hasKey(p)) throw new AiError("config", "No API key");
    try {
      const client = await anthropicClient(p);
      const ids: string[] = [];
      for await (const m of client.models.list({ limit: 100 }, { signal })) ids.push(m.id);
      return ids;
    } catch (e) {
      throw await mapAnthropicError(e);
    }
  }
  let res: Response;
  try {
    res = await fetchFor(p)(`${p.baseUrl}/models`, { method: "GET", headers: openaiHeaders(p), signal });
  } catch (e) {
    throw networkError(e);
  }
  if (!res.ok) throw await errorFromResponse(res);
  try {
    const j = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; model?: string }> };
    const ids = (j.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");
    // Ollama's native /api/tags shape, in case the base URL points there.
    if (!ids.length && j.models) return j.models.map((m) => m.model ?? m.name ?? "").filter(Boolean);
    return ids.sort();
  } catch {
    throw new AiError("badResponse", "Unexpected response from the server");
  }
}

/** Network failures in a browser may be CORS / local-network blocks: the settings show setup hints then. */
export function mayBeCors(e: unknown, p: AiProvider): boolean {
  return !viaShell && e instanceof AiError && e.kind === "network" && p.adapter === "openai";
}
