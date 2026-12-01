// Pure (Electron-free) parts of the AI provider bridge: validation, URL scoping, header handling and the provider
// registry. aiBridge.ts adds the Electron bits (safeStorage, net.fetch, IPC). Unit-tested in test/aiBridge.test.ts.
import { AI_KEY_PLACEHOLDER, type AiSaveResult } from "./shellApi";

export const MAX_AI_BODY = 8 * 1024 * 1024;

/** Headers the page may not set (hop-by-hop, or ones that would let it impersonate / leak credentials). */
const DROPPED_HEADERS = new Set(["host", "content-length", "connection", "origin", "cookie", "keep-alive", "transfer-encoding", "upgrade", "te", "trailer", "proxy-authorization", "proxy-connection"]);

export const validProviderId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);

/** Normalized base URL (http/https, no trailing slash, no credentials / fragment), or null. */
export function normalizeBaseUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  u.hash = "";
  return u.href.replace(/\/+$/, "");
}

/** `url` is the provider's baseUrl or below it: the prefix must end at "/", "?" or the end of the URL. */
export function urlInScope(baseUrl: string, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const base = baseUrl.replace(/\/+$/, "");
  const href = u.href;
  if (!href.startsWith(base)) return false;
  const next = href.charAt(base.length);
  return next === "" || next === "/" || next === "?";
}

/**
 * Header map for the outgoing request: forbidden headers dropped, the key placeholder replaced by the stored key.
 * Returns an error string when the placeholder is used but no key is stored.
 */
export function buildHeaders(headers: unknown, key: string | undefined): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const out: Record<string, string> = {};
  if (headers && typeof headers === "object") {
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
      if (typeof v !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k)) continue;
      if (DROPPED_HEADERS.has(k.toLowerCase())) continue;
      if (v.includes(AI_KEY_PLACEHOLDER)) {
        if (!key) return { ok: false, error: "no key stored" };
        out[k] = v.split(AI_KEY_PLACEHOLDER).join(key);
      } else out[k] = v;
    }
  }
  return { ok: true, headers: out };
}

/** Error text safe to hand to the page: the key never appears. */
export function sanitizeMessage(message: string, key?: string): string {
  return key ? message.split(key).join("***") : message;
}

export interface ProviderRecord {
  id: string;
  baseUrl: string;
  keyEnc?: string;
}

export interface Crypto {
  /** False: keys are kept in memory only. */
  available(): boolean;
  encrypt(s: string): string;
  decrypt(b64: string): string;
}

/** Providers + keys. `load` / `store` persist the JSON list; plaintext keys never reach `store`. */
export class ProviderRegistry {
  private records = new Map<string, ProviderRecord>();
  private memKeys = new Map<string, string>();

  constructor(
    private crypto: Crypto,
    private store: (records: ProviderRecord[]) => void,
    initial: ProviderRecord[] = [],
  ) {
    for (const r of initial) if (validProviderId(r?.id) && normalizeBaseUrl(r.baseUrl)) this.records.set(r.id, { id: r.id, baseUrl: normalizeBaseUrl(r.baseUrl)!, keyEnc: typeof r.keyEnc === "string" ? r.keyEnc : undefined });
  }

  baseUrl(id: string): string | null {
    return this.records.get(id)?.baseUrl ?? null;
  }

  key(id: string): string | undefined {
    const mem = this.memKeys.get(id);
    if (mem) return mem;
    const enc = this.records.get(id)?.keyEnc;
    if (!enc || !this.crypto.available()) return undefined;
    try {
      return this.crypto.decrypt(enc) || undefined;
    } catch {
      return undefined;
    }
  }

  save(p: { id: unknown; baseUrl: unknown; key?: unknown }): AiSaveResult {
    if (!validProviderId(p.id)) return { ok: false, detail: "invalid provider id" };
    const baseUrl = normalizeBaseUrl(p.baseUrl);
    if (!baseUrl) return { ok: false, detail: "invalid base URL" };
    if (p.key !== undefined && p.key !== null && typeof p.key !== "string") return { ok: false, detail: "invalid key" };
    const rec: ProviderRecord = { id: p.id, baseUrl, keyEnc: this.records.get(p.id)?.keyEnc };
    let persisted = true;
    if (p.key === null || p.key === "") {
      rec.keyEnc = undefined;
      this.memKeys.delete(p.id);
    } else if (typeof p.key === "string") {
      if (this.crypto.available()) {
        try {
          rec.keyEnc = this.crypto.encrypt(p.key);
          this.memKeys.delete(p.id);
        } catch {
          return { ok: false, detail: "could not encrypt the key" };
        }
      } else {
        rec.keyEnc = undefined;
        this.memKeys.set(p.id, p.key);
        persisted = false;
      }
    } else if (this.memKeys.has(p.id)) persisted = false;
    this.records.set(p.id, rec);
    try {
      this.persist();
    } catch {
      return { ok: false, detail: "could not save the provider list" };
    }
    return { ok: true, hasKey: this.hasKey(p.id), persisted };
  }

  remove(id: string): void {
    this.memKeys.delete(id);
    if (this.records.delete(id)) {
      try {
        this.persist();
      } catch {
        /* keep going: the in-memory state is already updated */
      }
    }
  }

  hasKey(id: string): boolean {
    return this.memKeys.has(id) || !!this.records.get(id)?.keyEnc;
  }

  keyed(): string[] {
    return [...this.records.keys()].filter((id) => this.hasKey(id));
  }

  private persist(): void {
    this.store([...this.records.values()].map((r) => (r.keyEnc ? { id: r.id, baseUrl: r.baseUrl, keyEnc: r.keyEnc } : { id: r.id, baseUrl: r.baseUrl })));
  }
}
