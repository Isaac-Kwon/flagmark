// Privacy scrub for the debug usage JSON and log text before users paste them into public issues.
// Pure and dependency-free: findSensitive() lists candidates, applyScrub() replaces the chosen ones with stable
// placeholders (same original -> same placeholder in every text). Detection is pattern based; replacement is
// literal (every occurrence of a masked original, with token boundaries), so it also catches bare repeats.

export type ScrubCategory =
  | "userPath"
  | "fileName"
  | "email"
  | "ip"
  | "host"
  | "url"
  | "aiError"
  | "pdfWarning"
  | "modelName"
  | "timezone"
  | "userAgent";

export interface Finding {
  id: string;
  category: ScrubCategory;
  original: string;
  replacement: string;
  count: number;
  defaultMasked: boolean;
}

export const SCRUB_CATEGORIES: readonly ScrubCategory[] = [
  "userPath",
  "fileName",
  "email",
  "ip",
  "host",
  "url",
  "aiError",
  "pdfWarning",
  "modelName",
  "timezone",
  "userAgent",
];

export const DEFAULT_MASKED: Readonly<Record<ScrubCategory, boolean>> = {
  userPath: true,
  fileName: true,
  email: true,
  ip: true,
  host: true,
  url: true,
  aiError: true,
  pdfWarning: true,
  modelName: false,
  timezone: false,
  userAgent: false,
};

// ---------- helpers ----------

const GENERIC_USERS = new Set(["public", "default", "shared", "runner", "runneradmin", "all users", "default user", "defaultuser0", "user"]);

const PUBLIC_EXACT = new Set([
  "github.com",
  "isaack.dev",
  "api.anthropic.com",
  "api.openai.com",
  "generativelanguage.googleapis.com",
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
  "cdn.jsdelivr.net",
  "cdnjs.cloudflare.com",
  "unpkg.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);
const PUBLIC_SUFFIX = [".github.io", ".github.com", ".githubusercontent.com", ".isaack.dev"];

function isPublicHost(h: string): boolean {
  const x = h.toLowerCase().replace(/\.$/, "");
  if (PUBLIC_EXACT.has(x)) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(x)) return true;
  return PUBLIC_SUFFIX.some((s) => x.endsWith(s));
}

/** Host part of a URL (without userinfo and port) plus whether userinfo was present. */
function urlParts(u: string): { host: string; userinfo: boolean } {
  const m = /^[a-z]+:\/\/([^/?#]*)/i.exec(u);
  let a = m ? m[1] : "";
  const at = a.lastIndexOf("@");
  const userinfo = at >= 0;
  a = a.slice(at + 1);
  if (a.startsWith("[")) {
    const c = a.indexOf("]");
    return { host: c >= 0 ? a.slice(0, c + 1) : a, userinfo };
  }
  return { host: a.replace(/:\d*$/, ""), userinfo };
}

const SECRET_QUERY = /[?&#](?:key|api[_-]?key|token|access_token|auth|password|secret|sig|signature)=/i;
const NOT_HOST_TLD = new Set([
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "css", "html", "htm", "json", "wasm", "map", "vue", "py", "exe", "dll", "node", "txt", "md",
  "pdf", "tex", "bib", "png", "jpg", "jpeg", "svg", "gif", "webp", "ico", "woff", "woff2", "ttf", "gz", "zip", "log", "yml", "yaml",
]);
const IPV4_SRC = String.raw`(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const IPV4_FULL = new RegExp(`^${IPV4_SRC}$`);

function isValidIpv6(s: string): boolean {
  if (!s.includes(":")) return false;
  const dbl = s.indexOf("::");
  if (dbl !== s.lastIndexOf("::")) return false;
  if (s.includes(":::")) return false;
  if (dbl < 0) {
    const g = s.split(":");
    return g.length === 8 && g.every((x) => /^[0-9a-fA-F]{1,4}$/.test(x));
  }
  const [a, b] = s.split("::");
  const ga = a ? a.split(":") : [];
  const gb = b ? b.split(":") : [];
  return ga.length + gb.length <= 7 && [...ga, ...gb].every((x) => /^[0-9a-fA-F]{1,4}$/.test(x));
}

// ---------- detection ----------

interface Raw {
  cat: ScrubCategory;
  s: number;
  e: number;
  orig: string;
  /** Group key for placeholder numbering (defaults to orig). */
  key?: string;
  /** userPath: the user name segment. */
  name?: string;
}

const FILE_EXT = String.raw`(?:synctex\.gz|pdf|tex|bib|synctex|md|docx|txt)`;
const RE_FILE_END = new RegExp(String.raw`\.(?:synctex\.gz|pdf|tex|bib|synctex|md|docx|txt)$`, "i");
const NAME_TOKEN = String.raw`[^\\\/\s"'<>:|*?,;()\[\]{}]+`;

const RE_URL = /\b(?:https?|wss?):\/\/[^\s"'<>\\`^{}|]+/gi;
const RE_WIN_USER = new RegExp(
  String.raw`(?:file:\/\/\/)?[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)(?:${NAME_TOKEN}(?: ${NAME_TOKEN}){1,2}(?=\\|\/)|${NAME_TOKEN})`,
  "gi",
);
const RE_UNIX_USER = new RegExp(String.raw`(?<![\w.:\/\\-])\/(?:Users|home)\/(?:${NAME_TOKEN}(?: ${NAME_TOKEN}){1,2}(?=\\|\/)|${NAME_TOKEN})`, "g");
const RE_FILE_QUOTED = new RegExp(String.raw`(["'\u201c\u2018\x60])([^"'\u201d\u2019\x60\r\n<>]{1,150}?\.${FILE_EXT})\1`, "gi");
const RE_FILE_SEG = new RegExp(String.raw`(?<=[\\/])[^\\/\r\n"<>|:*?]{1,150}?\.${FILE_EXT}(?![\w\u0080-\uffff])`, "gi");
const RE_FILE_BARE = new RegExp(String.raw`(?<![\w\u0080-\uffff.\-])[\w\u0080-\uffff][\w\u0080-\uffff\-+&.]*\.${FILE_EXT}(?![\w\u0080-\uffff])`, "gi");
const RE_EMAIL = /(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/g;
const RE_IPV4 = new RegExp(String.raw`(?<![\w.\-])${IPV4_SRC}(?![\w\-]|\.\w)`, "g");
const RE_IPV6 = /(?<![\w:.])[0-9a-fA-F:]{3,45}(?![\w:])/g;
const RE_ERRNO_HOST = /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)\s+([A-Za-z0-9][A-Za-z0-9._\-]*)/g;
const RE_HOST_PORT = /(?<![\w.\-@\/])([A-Za-z0-9][A-Za-z0-9\-]*(?:\.[A-Za-z0-9][A-Za-z0-9\-]*)+):(\d{2,5})(?!\w|:\d)/g;
const RE_PRIVATE_TLD = /(?<![\w.\-@\/])[A-Za-z0-9][A-Za-z0-9\-]*(?:\.[A-Za-z0-9][A-Za-z0-9\-]*)*\.(?:lan|localdomain|intranet)(?![\w\-]|\.\w)/gi;
const RE_AI_FAIL = /\bjob \S+ failed in \d+ ms(?:, tokens in \d+ out \d+)?, [\w-]+: ([^\n]*(?:\n {2}[^\n]*)*)/g;
const RE_FONT_SYS = /Cannot load system font: ([^\n,;]+)/g;
const RE_PDF_WARN = /Warning: ([^\n]*font[^\n]*)/gi;
const RE_MODEL_JOB = /\bjob \S+ start \([^\n]*?\bmodel ([^\s)]+)\)/g;
const RE_MODEL_JSON = /"model"\s*:\s*"([^"\\\n]+)"/g;
const RE_TZ_ENV = /\btz ([A-Za-z][\w+\-/]*)/g;
const RE_TZ_JSON = /"(?:timeZone|timezone|tz)"\s*:\s*"([^"\\\n]+)"/g;
const RE_UA_ENV = /(?<=· )ua (\S[^\n]*)$/gm;
const RE_UA_JSON = /"userAgent"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;

function groupStart(m: RegExpExecArray, g = 1): number {
  // Capture group offset: groups here are always a suffix of the match.
  return m.index + m[0].length - m[g].length;
}

function detect(text: string): Raw[] {
  const raws: Raw[] = [];
  const allowedUrls: [number, number][] = [];
  let m: RegExpExecArray | null;

  // URLs
  RE_URL.lastIndex = 0;
  while ((m = RE_URL.exec(text))) {
    const url = m[0].replace(/[.,;:!?)\]}'"]+$/, "");
    const { host, userinfo } = urlParts(url);
    const pub = isPublicHost(host);
    if (!userinfo && pub && !SECRET_QUERY.test(url)) allowedUrls.push([m.index, m.index + url.length]);
    else raws.push({ cat: "url", s: m.index, e: m.index + url.length, orig: url });
  }

  // User paths
  for (const re of [RE_WIN_USER, RE_UNIX_USER]) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const full = m[0];
      const nameStart = Math.max(full.lastIndexOf("\\"), full.lastIndexOf("/")) + 1;
      // Multi-word names: the name starts after the "Users"/"home" segment, not after the last separator.
      const segM = /(?:Users|home)(?:\\\\|\\|\/)/i.exec(full);
      const ns = segM ? segM.index + segM[0].length : nameStart;
      const name = full.slice(ns);
      if (!name || name.includes("<") || GENERIC_USERS.has(name.toLowerCase())) continue;
      raws.push({ cat: "userPath", s: m.index, e: m.index + full.length, orig: full, name: name.toLowerCase() });
    }
  }

  // File names
  const inAllowedUrl = (s: number, e: number) => allowedUrls.some(([a, b]) => s >= a && e <= b);
  const addFile = (s: number, orig: string) => {
    if (/^THIRD_PARTY_NOTICES\.txt$/i.test(orig) || orig.includes("<")) return;
    if (inAllowedUrl(s, s + orig.length)) return;
    raws.push({ cat: "fileName", s, e: s + orig.length, orig });
  };
  RE_FILE_QUOTED.lastIndex = 0;
  while ((m = RE_FILE_QUOTED.exec(text))) {
    // A quoted path: only its last segment is the file name (the folders stay readable, the user name has its own finding).
    const q = m[2]!;
    const cut = Math.max(q.lastIndexOf("/"), q.lastIndexOf("\\")) + 1;
    addFile(m.index + 1 + cut, q.slice(cut));
  }
  for (const re of [RE_FILE_SEG, RE_FILE_BARE]) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) addFile(m.index, m[0]);
  }

  // E-mail
  RE_EMAIL.lastIndex = 0;
  while ((m = RE_EMAIL.exec(text))) {
    const tld = m[0].slice(m[0].lastIndexOf(".") + 1).toLowerCase();
    if (!/^[a-z]{2,}$/.test(tld) || NOT_HOST_TLD.has(tld)) continue;
    raws.push({ cat: "email", s: m.index, e: m.index + m[0].length, orig: m[0] });
  }

  // IPv4
  RE_IPV4.lastIndex = 0;
  while ((m = RE_IPV4.exec(text))) {
    const ip = m[0];
    if (ip === "0.0.0.0" || ip.startsWith("127.")) continue;
    if (m.index > 0 && text[m.index - 1] === "/" && text[m.index - 2] !== "/") continue; // Chrome/130.0.0.0
    if (/(?:version|ver|electron|chrome|chromium|node|firefox|safari|edge|build|rev|v)\s*[:=]?\s*$/i.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
    raws.push({ cat: "ip", s: m.index, e: m.index + ip.length, orig: ip });
  }
  // IPv6
  RE_IPV6.lastIndex = 0;
  while ((m = RE_IPV6.exec(text))) {
    const c = m[0];
    if (!c.includes("::") && c.split(":").length !== 8) continue;
    if (c === "::" || c === "::1" || !isValidIpv6(c)) continue;
    raws.push({ cat: "ip", s: m.index, e: m.index + c.length, orig: c });
  }

  // Hosts
  const addHost = (s: number, h: string) => {
    if (h.includes("<") || isPublicHost(h) || IPV4_FULL.test(h) || !/[A-Za-z]/.test(h)) return;
    raws.push({ cat: "host", s, e: s + h.length, orig: h });
  };
  RE_ERRNO_HOST.lastIndex = 0;
  while ((m = RE_ERRNO_HOST.exec(text))) addHost(groupStart(m), m[1].replace(/[.\-]+$/, ""));
  RE_HOST_PORT.lastIndex = 0;
  while ((m = RE_HOST_PORT.exec(text))) {
    const tld = m[1].slice(m[1].lastIndexOf(".") + 1).toLowerCase();
    if (!/^[a-z]{2,}$/.test(tld) || NOT_HOST_TLD.has(tld)) continue;
    addHost(m.index, m[1]);
  }
  RE_PRIVATE_TLD.lastIndex = 0;
  while ((m = RE_PRIVATE_TLD.exec(text))) addHost(m.index, m[0]);

  // AI failure detail
  RE_AI_FAIL.lastIndex = 0;
  while ((m = RE_AI_FAIL.exec(text))) {
    const d = m[1];
    if (!d || d.startsWith("<ai-error-detail>")) continue;
    raws.push({ cat: "aiError", s: groupStart(m), e: groupStart(m) + d.length, orig: d });
  }
  // pdf.js warnings
  RE_FONT_SYS.lastIndex = 0;
  while ((m = RE_FONT_SYS.exec(text))) {
    const f = m[1].trim();
    if (f && !f.includes("<")) raws.push({ cat: "pdfWarning", s: groupStart(m), e: groupStart(m) + m[1].length, orig: m[1], key: "font:" + m[1] });
  }
  RE_PDF_WARN.lastIndex = 0;
  while ((m = RE_PDF_WARN.exec(text))) {
    if (/^Cannot load system font:/.test(m[1]) || m[1].startsWith("<pdf-warning>") || m[1].includes("<font-")) continue;
    raws.push({ cat: "pdfWarning", s: groupStart(m), e: groupStart(m) + m[1].length, orig: m[1], key: "warn:" + m[1] });
  }
  // Models
  for (const re of [RE_MODEL_JOB, RE_MODEL_JSON]) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const v = m[1];
      if (v.includes("<") || v === "undefined" || v === "null") continue;
      raws.push({ cat: "modelName", s: groupStart(m), e: groupStart(m) + v.length, orig: v });
    }
  }
  // Time zone
  for (const re of [RE_TZ_ENV, RE_TZ_JSON]) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const v = m[1];
      if (v.includes("<")) continue;
      raws.push({ cat: "timezone", s: groupStart(m), e: groupStart(m) + v.length, orig: v });
    }
  }
  // User agent
  for (const re of [RE_UA_ENV, RE_UA_JSON]) {
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const v = m[1];
      if (!v || v.startsWith("<user-agent>")) continue;
      raws.push({ cat: "userAgent", s: groupStart(m), e: groupStart(m) + v.length, orig: v });
    }
  }

  // Same-category containment (a file name inside a longer file name with spaces, duplicates).
  const out: Raw[] = [];
  for (const cat of SCRUB_CATEGORIES) {
    const list = raws.filter((r) => r.cat === cat).sort((a, b) => a.s - b.s || b.e - a.e);
    let maxEnd = -1;
    for (const r of list) {
      if (r.e <= maxEnd) continue;
      maxEnd = r.e;
      out.push(r);
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

// ---------- literal matching (shared by count and apply) ----------

const WORDISH = /[\w\u0080-\uffff]/;
const PREV_BAD = /[\w\u0080-\uffff.\-]/;

function boundOK(text: string, s: number, e: number, cat: ScrubCategory, orig: string): boolean {
  if (cat === "url" || cat === "aiError" || cat === "pdfWarning" || cat === "userAgent") return true;
  const prev = s > 0 ? text[s - 1] : "";
  const next = e < text.length ? text[e] : "";
  if (cat === "ip" && orig.includes(":")) return !/[\w:.]/.test(prev) && !/[\w:]/.test(next);
  if (cat === "userPath") {
    if (orig[0] === "/" ? /[\w.:\/\\-]/.test(prev) : /\w/.test(prev)) return false;
  } else if (prev && PREV_BAD.test(prev)) return false;
  if (next && (WORDISH.test(next) || next === "-")) return false;
  if (next === "." && e + 1 < text.length && WORDISH.test(text[e + 1])) return false;
  return true;
}

function literalSpans(text: string, f: { category: ScrubCategory; original: string }): [number, number][] {
  const out: [number, number][] = [];
  const o = f.original;
  if (!o) return out;
  let i = text.indexOf(o);
  while (i >= 0) {
    const e = i + o.length;
    if (boundOK(text, i, e, f.category, o)) {
      out.push([i, e]);
      i = text.indexOf(o, e);
    } else i = text.indexOf(o, i + 1);
  }
  return out;
}

// ---------- public API ----------

export function findSensitive(texts: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  const byKey = new Map<string, Finding>();
  const counters = new Map<string, number>();
  const groupNum = new Map<string, number>();
  const bump = (k: string) => {
    const n = (counters.get(k) ?? 0) + 1;
    counters.set(k, n);
    return n;
  };
  for (const text of texts) {
    for (const r of detect(text)) {
      const k = r.cat + "\0" + r.orig;
      if (byKey.has(k)) continue;
      const gk = r.cat + "\0" + (r.name ?? r.key ?? r.orig);
      let gn = groupNum.get(gk);
      if (gn === undefined) {
        gn = bump("g:" + r.cat);
        groupNum.set(gk, gn);
      }
      let replacement: string;
      switch (r.cat) {
        case "userPath":
          replacement = r.orig.slice(0, r.orig.length - r.name!.length) + `<user-${gn}>`;
          break;
        case "fileName":
          replacement = `<file-${gn}>` + (RE_FILE_END.exec(r.orig)?.[0] ?? "");
          break;
        case "email": replacement = `<email-${gn}>`; break;
        case "ip": replacement = `<ip-${gn}>`; break;
        case "host": replacement = `<host-${gn}>`; break;
        case "url": replacement = `<url-${gn}>`; break;
        case "aiError": replacement = "<ai-error-detail>"; break;
        case "pdfWarning": replacement = r.key?.startsWith("font:") ? `<font-${gn}>` : "<pdf-warning>"; break;
        case "modelName": replacement = `<model-${gn}>`; break;
        case "timezone": replacement = "<tz>"; break;
        default: replacement = "<user-agent>";
      }
      const f: Finding = {
        id: `${r.cat}:${bump("id:" + r.cat)}`,
        category: r.cat,
        original: r.orig,
        replacement,
        count: 0,
        defaultMasked: DEFAULT_MASKED[r.cat],
      };
      byKey.set(k, f);
      findings.push(f);
    }
  }
  for (const f of findings) for (const t of texts) f.count += literalSpans(t, f).length;
  return findings;
}

export function applyScrub(text: string, findings: readonly Finding[], masked: ReadonlySet<string>): string {
  const active = findings.filter((f) => masked.has(f.id) && f.original).sort((a, b) => b.original.length - a.original.length);
  if (!active.length) return text;
  const taken = new Uint8Array(text.length);
  const edits: [number, number, string][] = [];
  for (const f of active) {
    for (const [s, e] of literalSpans(text, f)) {
      let free = true;
      for (let i = s; i < e; i++) {
        if (taken[i]) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      taken.fill(1, s, e);
      edits.push([s, e, f.replacement]);
    }
  }
  edits.sort((a, b) => a[0] - b[0]);
  let out = "";
  let pos = 0;
  for (const [s, e, r] of edits) {
    out += text.slice(pos, s) + r;
    pos = e;
  }
  return out + text.slice(pos);
}
