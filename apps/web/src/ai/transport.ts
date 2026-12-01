// Transport for provider requests (docs/LLM.md A.3). Both adapters take a `fetch`: in a browser it is the page's
// own fetch; in the Electron shell (pdfReviewerShell.ai) it is a fetch that the main process performs, so CORS,
// mixed content and local-network limits do not apply and the key placeholder is filled in there.
import { AI_KEY_PLACEHOLDER, type AiHttpEvent } from "../../../electron/src/shellApi";
import type { AiProvider } from "./config";
import { shellAi } from "./store";

export { AI_KEY_PLACEHOLDER };

type FetchFn = typeof fetch;

function headersToRecord(h: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  new Headers(h).forEach((v, k) => (out[k] = v));
  return out;
}

async function bodyToString(body: BodyInit | null | undefined): Promise<string | undefined> {
  if (body === null || body === undefined) return undefined;
  if (typeof body === "string") return body;
  return await new Response(body).text();
}

/** A fetch that runs in the shell's main process for `provider`. */
function shellFetch(provider: AiProvider): FetchFn {
  const bridge = shellAi!;
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : null;
    const url = req ? req.url : String(input);
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "POST") throw new TypeError(`Unsupported method ${method}`);
    const headers = { ...headersToRecord(req?.headers), ...headersToRecord(init?.headers) };
    const body = await bodyToString(init?.body ?? (req && method === "POST" ? await req.text() : undefined));
    const signal = init?.signal ?? req?.signal ?? null;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    return await new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
      let settled = false;
      let finished = false;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
        cancel() {
          if (!finished) bridge.abort(id);
        },
      });
      const onAbort = () => {
        bridge.abort(id);
        const err = new DOMException("Aborted", "AbortError");
        if (!settled) {
          settled = true;
          reject(err);
        } else if (!finished) {
          finished = true;
          controller?.error(err);
        }
      };
      const sink = (e: AiHttpEvent) => {
        switch (e.type) {
          case "head":
            if (!settled) {
              settled = true;
              resolve(new Response(stream, { status: e.status, statusText: e.statusText, headers: e.headers }));
            }
            break;
          case "chunk":
            controller?.enqueue(e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data as ArrayLike<number>));
            break;
          case "end":
            finished = true;
            signal?.removeEventListener("abort", onAbort);
            controller?.close();
            break;
          case "error":
            finished = true;
            signal?.removeEventListener("abort", onAbort);
            if (!settled) {
              settled = true;
              reject(new TypeError(e.message));
            } else controller?.error(new TypeError(e.message));
            break;
        }
      };
      const id = bridge.request({ providerId: provider.id, url, method: method as "GET" | "POST", headers, body }, sink);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }) as FetchFn;
}

/** The fetch to use for this provider. */
export function fetchFor(provider: AiProvider): FetchFn {
  return shellAi ? shellFetch(provider) : (globalThis.fetch.bind(globalThis) as FetchFn);
}

/** Value to send where the key goes: the key itself (browser) or the placeholder the shell replaces. */
export function keyForRequest(provider: AiProvider): string {
  return shellAi ? AI_KEY_PLACEHOLDER : provider.apiKey.trim();
}

/** True when requests go through the shell (no CORS / mixed-content hints needed). */
export const viaShell = !!shellAi;
