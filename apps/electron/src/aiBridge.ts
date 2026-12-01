// AI provider bridge, main-process side (docs/LLM.md A.2-A.3): the page asks for HTTP requests to providers it
// registered; this process adds the stored key, performs the request (no CORS / mixed-content limits) and streams the
// response back. Keys never reach the renderer and are never logged or written in plaintext.
import { app, net, safeStorage, type WebContents } from "electron";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_AI_BODY, ProviderRegistry, buildHeaders, sanitizeMessage, urlInScope, type ProviderRecord } from "./aiCore";
import { IPC, type AiHttpEvent, type AiProviderEndpoint, type AiSaveResult } from "./shellApi";

let registry: ProviderRegistry | null = null;

function reg(): ProviderRegistry {
  if (registry) return registry;
  const file = join(app.getPath("userData"), "ai-providers.json");
  let initial: ProviderRecord[] = [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(parsed)) initial = parsed;
  } catch {
    /* none yet, or unreadable: start empty */
  }
  registry = new ProviderRegistry(
    {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s).toString("base64"),
      decrypt: (b) => safeStorage.decryptString(Buffer.from(b, "base64")),
    },
    (records) => {
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(records, null, 2), "utf8");
      renameSync(tmp, file);
    },
    initial,
  );
  return registry;
}

export const saveProvider = (p: AiProviderEndpoint): AiSaveResult => reg().save({ id: p?.id, baseUrl: p?.baseUrl, key: p?.key });
export const removeProvider = (id: unknown): void => reg().remove(String(id));
export const keyedProviders = (): string[] => reg().keyed();

/** webContents id -> request id -> controller. Scoped per window so one window cannot abort another's request. */
const controllers = new Map<number, Map<string, AbortController>>();

export function abortRequest(wcId: number, requestId: unknown): void {
  const c = controllers.get(wcId)?.get(String(requestId));
  if (c) c.abort();
}

export function abortAllFor(wcId: number): void {
  const m = controllers.get(wcId);
  if (!m) return;
  for (const c of m.values()) c.abort();
  controllers.delete(wcId);
}

export async function request(sender: WebContents, requestId: unknown, req: unknown): Promise<void> {
  const id = typeof requestId === "string" && requestId.length > 0 && requestId.length <= 100 ? requestId : "";
  if (!id) return;
  let key: string | undefined;
  const send = (event: AiHttpEvent): void => {
    if (sender.isDestroyed()) return;
    if (event.type === "error") event = { type: "error", message: sanitizeMessage(event.message, key) };
    sender.send(IPC.aiEvent, { id, event });
  };
  const r = (req ?? {}) as Record<string, unknown>;
  const providerId = String(r.providerId ?? "");
  const base = reg().baseUrl(providerId);
  if (!base) return send({ type: "error", message: "unknown provider" });
  const url = typeof r.url === "string" ? r.url : "";
  if (!urlInScope(base, url)) return send({ type: "error", message: "url outside the provider endpoint" });
  const method = r.method === "GET" || r.method === "POST" ? r.method : null;
  if (!method) return send({ type: "error", message: "method not allowed" });
  const body = typeof r.body === "string" && method === "POST" ? r.body : undefined;
  if (body !== undefined && Buffer.byteLength(body) > MAX_AI_BODY) return send({ type: "error", message: "request body too large" });
  key = reg().key(providerId);
  const h = buildHeaders(r.headers, key);
  if (!h.ok) return send({ type: "error", message: h.error });

  const ac = new AbortController();
  let mine = controllers.get(sender.id);
  if (!mine) controllers.set(sender.id, (mine = new Map()));
  mine.set(id, ac);
  try {
    const res = await net.fetch(url, { method, headers: h.headers, body, signal: ac.signal, redirect: "manual" });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    send({ type: "head", status: res.status, statusText: res.statusText, headers });
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        if (sender.isDestroyed()) {
          ac.abort();
          break;
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) send({ type: "chunk", data: value });
      }
    }
    send({ type: "end" });
  } catch (err) {
    send({ type: "error", message: ac.signal.aborted ? "aborted" : err instanceof Error ? err.message : String(err) });
  } finally {
    mine.delete(id);
    if (mine.size === 0 && controllers.get(sender.id) === mine) controllers.delete(sender.id);
  }
}
