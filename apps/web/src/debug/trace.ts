// Input trace for the debug log: at the Verbose ("debug") level every click, key combo, focus change, scroll, resize
// and so on is recorded as one compact line (src "input"), so a developer can replay what the user did.
// Privacy: no typed text, no clipboard text, no selected text and no document text is ever logged. Targets inside
// document content (PDF text layer, notes editor, recent documents, AI results) are described by region only.
// Every handler starts with a levelEnabled() check, so the cost is zero while recording is off.
import { isUiString } from "../app/i18n";
import { levelEnabled, logEvent } from "./log";

/**
 * Visible text (button text, aria-label, title, dialog title, option text) becomes a label only when it is one of
 * the app's own UI strings (allowlist, see isUiString): text from documents, notes, file names or AI results never
 * is, wherever it appears on screen. Overridable in tests.
 */
let labelAllowed: (text: string) => boolean = isUiString;
export function setLabelAllowlistForTests(fn: (text: string) => boolean): void {
  labelAllowed = fn;
}
/** `text` (trimmed, clipped) when it is an allowed UI string, else "". */
function uiLabel(text: string | null | undefined, max: number): string {
  const s = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  return s && labelAllowed(s) ? clip(s, max) : "";
}

// ---- minimal DOM shapes (so the pure helpers are testable without a DOM) --------------------------------------------

export interface TraceEl {
  tagName?: string;
  className?: unknown;
  textContent?: string | null;
  parentElement?: TraceEl | null;
  getAttribute?(name: string): string | null;
  ownerDocument?: { getElementById?(id: string): TraceEl | null } | null;
  querySelector?(sel: string): TraceEl | null;
  value?: unknown;
  checked?: boolean;
  type?: string;
  selectedIndex?: number;
  options?: ArrayLike<{ value?: string; text?: string; selected?: boolean }>;
  selectionStart?: number | null;
  selectionEnd?: number | null;
  isContentEditable?: boolean;
  files?: ArrayLike<unknown> | null;
  scrollTop?: number;
  scrollLeft?: number;
  scrollHeight?: number;
  documentElement?: TraceEl | null;
  nodeType?: number;
}

export interface TraceEvent {
  target?: TraceEl | null;
  button?: number;
  detail?: number;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  clientX?: number;
  clientY?: number;
  pointerType?: string;
  key?: string;
  keyCode?: number;
  repeat?: boolean;
  isComposing?: boolean;
  data?: string | null;
  deltaY?: number;
  persisted?: boolean;
  clipboardData?: { getData(type: string): string } | null;
  dataTransfer?: { files?: ArrayLike<{ type?: string; size?: number }> | null } | null;
  getModifierState?(key: string): boolean;
}

// ---- privacy regions ----------------------------------------------------------------------------------------------

/**
 * Regions whose text is never read: a target inside one is described by the region label only (plus tag / testid /
 * role / classes). Selectors are single compound selectors (tag, .class, #id, [attr], [attr=value]).
 * `pdf: true` regions get "pdf page N" from the nearest ancestor with data-page-number.
 * AUDIT HERE when adding document-content views.
 */
export const NO_TEXT_REGIONS: readonly { sel: string; label: string; pdf?: boolean }[] = [
  { sel: ".textLayer", label: "text layer", pdf: true },
  { sel: ".annotationLayer", label: "annotation layer", pdf: true },
  { sel: ".page[data-page-number]", label: "", pdf: true },
  { sel: ".cm-editor", label: "notes editor" },
  { sel: "[contenteditable]", label: "notes editor" },
  { sel: ".fv-cm", label: "full view text" },
  { sel: ".fv-raw", label: "full view text" },
  { sel: ".fv-text", label: "full view text" },
  { sel: ".fv-email", label: "full view email" },
  { sel: ".fv-file", label: "document name" },
  { sel: ".recent-list", label: "recent documents" },
  { sel: "[data-testid=recent-item]", label: "recent documents" },
  { sel: "[data-testid=recent-docs]", label: "recent documents" },
  { sel: ".menubar-recent", label: "recent documents" },
  { sel: "[data-testid=ai-panel]", label: "ai results" },
  { sel: ".aip-dock__body", label: "ai results" },
];

/** Form controls whose textContent / value is never read. */
export const NO_TEXT_TAGS: ReadonlySet<string> = new Set(["input", "textarea", "select"]);

const MAX_DESC = 160;
const MAX_LABEL = 40;
const MAX_DEPTH = 60;

// ---- tiny selector matcher ----------------------------------------------------------------------------------------

function attr(el: TraceEl, name: string): string | null {
  try {
    const v = el.getAttribute?.(name);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

function tagOf(el: TraceEl): string {
  return typeof el.tagName === "string" ? el.tagName.toLowerCase() : "";
}

function classesOf(el: TraceEl): string[] {
  let raw = attr(el, "class");
  if (raw === null && typeof el.className === "string") raw = el.className;
  return raw ? raw.split(/\s+/).filter(Boolean) : [];
}

const TOKEN = /(\.[\w-]+)|(#[\w-]+)|(\[[\w-]+(?:=[^\]]+)?\])/g;

function matches(el: TraceEl, sel: string): boolean {
  const m = /^[\w-]*/.exec(sel);
  const tag = m ? m[0] : "";
  if (tag && tagOf(el) !== tag.toLowerCase()) return false;
  const classes = classesOf(el);
  for (const tok of sel.slice(tag.length).match(TOKEN) ?? []) {
    if (tok[0] === ".") {
      if (!classes.includes(tok.slice(1))) return false;
    } else if (tok[0] === "#") {
      if (attr(el, "id") !== tok.slice(1)) return false;
    } else {
      const [name, val] = tok.slice(1, -1).split("=") as [string, string | undefined];
      const a = attr(el, name);
      if (a === null) return false;
      if (val === undefined) {
        if (name === "contenteditable" && a === "false") return false;
      } else if (a !== val) return false;
    }
  }
  return true;
}

function ancestors(el: TraceEl): TraceEl[] {
  const out: TraceEl[] = [];
  let cur: TraceEl | null | undefined = el;
  while (cur && out.length < MAX_DEPTH) {
    out.push(cur);
    cur = cur.parentElement;
  }
  return out;
}

// ---- descriptor ---------------------------------------------------------------------------------------------------

const LABEL_TAGS = new Set(["button", "a", "label", "summary", "option"]);
const LABEL_ROLES = new Set(["button", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option"]);
const INTERACTIVE_TAGS = new Set(["button", "a", "input", "select", "textarea", "summary", "label", "option"]);
const INTERACTIVE_ROLES = new Set([
  "button", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "checkbox", "radio", "switch", "link", "slider", "separator",
]);

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function dialogTitle(chain: TraceEl[]): string | null {
  for (const a of chain) {
    if (attr(a, "role") !== "dialog" && !classesOf(a).includes("dlg")) continue;
    let t = attr(a, "aria-label");
    if (!t) {
      const by = attr(a, "aria-labelledby");
      if (by) {
        try {
          t = a.ownerDocument?.getElementById?.(by)?.textContent ?? null;
        } catch {
          t = null;
        }
      }
    }
    if (!t) {
      try {
        t = a.querySelector?.(".dlg-title")?.textContent ?? null;
      } catch {
        t = null;
      }
    }
    return uiLabel(t, MAX_LABEL) || "?";
  }
  return null;
}

function paneOf(chain: TraceEl[]): string | null {
  for (const a of chain) {
    const cls = classesOf(a);
    if (cls.includes("pane--pdf")) return "pdf pane";
    if (cls.includes("pane--notes")) return "notes pane";
    if (cls.includes("pane--full")) return "full view pane";
    const id = attr(a, "data-testid");
    if (id === "menubar") return "menubar";
    if (id === "ai-dock" || id === "ai-dock-strip" || id === "ai-panel-window") return "ai dock";
  }
  return null;
}

function regionOf(chain: TraceEl[]): string | null {
  for (const a of chain) {
    for (const r of NO_TEXT_REGIONS) {
      if (!matches(a, r.sel)) continue;
      if (!r.pdf) return r.label;
      const holder = chain.find((x) => attr(x, "data-page-number") !== null);
      const n = holder ? attr(holder, "data-page-number") : null;
      return `pdf page ${n ?? "?"}${r.label ? " " + r.label : ""}`;
    }
  }
  return null;
}

/** True for fields whose name / id / autocomplete / testid suggests a secret (API keys, tokens, passwords). */
export function isSecretish(el: TraceEl): boolean {
  if (attr(el, "type") === "password" || el.type === "password") return true;
  const hay = ["name", "id", "autocomplete", "data-testid", "aria-label"].map((n) => attr(el, n) ?? "").join(" ");
  return /key|token|secret|passw/i.test(hay);
}

/** One-line description of an element. Never reads text from document content or form values. */
export function describe(el: TraceEl | null | undefined): string {
  if (!el) return "(none)";
  try {
    const chain = ancestors(el);
    const region = regionOf(chain);
    const tag = tagOf(el) || "?";
    const testid = attr(el, "data-testid");
    const id = attr(el, "id");
    const role = attr(el, "role");
    let ident = tag;
    if (testid) ident += `[data-testid=${clip(testid, 50)}]`;
    else if (id && !region) ident += `#${clip(id, 40)}`;
    if (role && !testid) ident += `[role=${role}]`;
    if (!region) {
      const name = attr(el, "name");
      if (name) ident += `[name=${clip(name, 30)}]`;
    }
    const type = attr(el, "type") ?? (typeof el.type === "string" ? el.type : null);
    if (type && (tag === "input" || tag === "button")) ident += `[type=${type}]`;
    if (!testid && !id) {
      const cls = classesOf(el).slice(0, 2);
      if (cls.length) ident += "." + cls.join(".");
    }

    let label = "";
    if (!region) {
      label = uiLabel(attr(el, "aria-label"), MAX_LABEL) || uiLabel(attr(el, "title"), MAX_LABEL);
      if (!label && !NO_TEXT_TAGS.has(tag) && (LABEL_TAGS.has(tag) || (role !== null && LABEL_ROLES.has(role)))) {
        label = uiLabel(typeof el.textContent === "string" ? el.textContent : "", MAX_LABEL);
      }
    }

    const ctx: string[] = [];
    if (region) ctx.push(region);
    const dlg = dialogTitle(chain);
    if (dlg) ctx.push(`dialog "${dlg}"`);
    const pane = paneOf(chain);
    if (pane) ctx.push(pane);

    const out = ident + (label ? ` "${label}"` : "") + (ctx.length ? ` in ${ctx.join(" / ")}` : "");
    return out.length > MAX_DESC ? out.slice(0, MAX_DESC - 1) + "…" : out;
  } catch {
    return "(unknown)";
  }
}

/** Climb from a click target (often an svg path) to the nearest button/link/control or element with a testid. */
export function interactiveTarget(el: TraceEl): TraceEl {
  let cur: TraceEl | null | undefined = el;
  for (let i = 0; cur && i < 6; i++, cur = cur.parentElement) {
    const role = attr(cur, "role");
    if (INTERACTIVE_TAGS.has(tagOf(cur)) || (role !== null && INTERACTIVE_ROLES.has(role)) || attr(cur, "data-testid")) return cur;
  }
  return el;
}

// ---- key formatting -----------------------------------------------------------------------------------------------

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "ScrollLock", "OS"]);
const NAMED_KEYS = new Set([
  "Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  "ContextMenu", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

export function modifiersOf(e: TraceEvent): string[] {
  const m: string[] = [];
  if (e.ctrlKey) m.push("Ctrl");
  if (e.altKey) m.push("Alt");
  if (e.shiftKey) m.push("Shift");
  if (e.metaKey) m.push("Meta");
  return m;
}

function isPrintable(key: string): boolean {
  return Array.from(key).length === 1;
}

/** "Ctrl+Shift+S", "Enter", "Shift+Tab", "Space". */
export function formatKey(e: TraceEvent): string {
  let k = e.key ?? "?";
  if (k === " ") k = "Space";
  else if (isPrintable(k)) k = k.toUpperCase();
  return [...modifiersOf(e), k].join("+");
}

// ---- element classification ---------------------------------------------------------------------------------------

const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "password"]);

function inputType(el: TraceEl): string {
  return (attr(el, "type") ?? (typeof el.type === "string" ? el.type : "")).toLowerCase();
}

function isEditable(el: TraceEl): boolean {
  const ce = attr(el, "contenteditable");
  return el.isContentEditable === true || (ce !== null && ce !== "false");
}

/** Keys typed here are text entry (counted, never logged individually). */
export function isTextEntry(el: TraceEl | null | undefined): boolean {
  if (!el) return false;
  const tag = tagOf(el);
  if (tag === "textarea") return true;
  if (tag === "input") return TEXT_INPUT_TYPES.has(inputType(el)) || inputType(el) === "number";
  return isEditable(el);
}

function isTextual(el: TraceEl): boolean {
  const tag = tagOf(el);
  if (tag === "textarea") return true;
  if (tag === "input") return TEXT_INPUT_TYPES.has(inputType(el));
  return isEditable(el);
}

// ---- state: pending line + debouncing -----------------------------------------------------------------------------

type Pending =
  | { kind: "typing"; el: TraceEl; desc: string; secret: boolean; chars: number; len: number | null }
  | { kind: "key"; text: string; n: number };

let pending: Pending | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const IDLE_MS = 1000;
const debounced = new Map<unknown, { timer: ReturnType<typeof setTimeout>; fn: () => void }>();
let lastFocus: unknown = null;
let wheelSum = 0;
let hadSelection = false;
let splitDrag: { x: number; y: number; desc: string } | null = null;
let installed = false;

function out(msg: string): void {
  logEvent("debug", "input", msg);
}

function flushPending(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const p = pending;
  pending = null;
  if (!p) return;
  if (p.kind === "key") out(p.n > 1 ? `${p.text} (x${p.n})` : p.text);
  else if (p.secret) out(`changed in ${p.desc}`);
  else if (p.chars > 0) out(`typed ${p.chars} chars in ${p.desc}` + (p.len !== null ? ` len=${p.len}` : ""));
  else if (p.len !== null) out(`input text len=${p.len} in ${p.desc}`);
}

function armIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    try {
      flushPending();
    } catch {
      /* never throw */
    }
  }, IDLE_MS);
  (idleTimer as { unref?: () => void }).unref?.();
}

/** Log a line, first flushing any pending typing / key entry so the order is kept. */
function emit(msg: string): void {
  flushPending();
  out(msg);
}

function pushKey(text: string, repeat: boolean): void {
  if (repeat && pending?.kind === "key" && pending.text === text) {
    pending.n++;
  } else {
    flushPending();
    pending = { kind: "key", text, n: 1 };
  }
  armIdle();
}

function typing(el: TraceEl, chars: number, len: number | null): void {
  if (pending?.kind !== "typing" || pending.el !== el) {
    flushPending();
    pending = { kind: "typing", el, desc: describe(el), secret: isSecretish(el), chars: 0, len: null };
  }
  pending.chars += chars;
  if (len !== null) pending.len = len;
  armIdle();
}

function debounce(key: unknown, ms: number, fn: () => void): void {
  const prev = debounced.get(key);
  if (prev) clearTimeout(prev.timer);
  const run = () => {
    debounced.delete(key);
    if (!levelEnabled("debug")) return;
    try {
      fn();
    } catch {
      /* never throw */
    }
  };
  const timer = setTimeout(run, ms);
  (timer as { unref?: () => void }).unref?.();
  debounced.set(key, { timer, fn: run });
}

/** Write out everything pending right now (typing, repeated keys, debounced scroll/resize/...). Also used before unload. */
export function flushTrace(): void {
  if (!levelEnabled("debug")) {
    resetTrace();
    return;
  }
  try {
    for (const { timer, fn } of [...debounced.values()]) {
      clearTimeout(timer);
      fn();
    }
    flushPending();
  } catch {
    /* never throw */
  }
}

/** Drop all pending state without logging (tests, recording stopped). */
export function resetTrace(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  pending = null;
  for (const { timer } of debounced.values()) clearTimeout(timer);
  debounced.clear();
  lastFocus = null;
  wheelSum = 0;
  hadSelection = false;
  splitDrag = null;
}

// ---- handlers (each starts with the level check) ------------------------------------------------------------------

const BUTTON_NAMES = ["L", "M", "R"];

function logPointer(kind: string, e: TraceEvent, forceButton?: number): void {
  const t = e.target;
  if (!t) return;
  const btn = forceButton ?? e.button ?? 0;
  const detail = e.detail ?? 0;
  const desc = describe(interactiveTarget(t));
  if (kind === "click" && detail === 0) {
    emit(`click kbd ${desc}`); // keyboard / script activation: no real pointer position
    return;
  }
  const mods = modifiersOf(e);
  const b = (BUTTON_NAMES[btn] ?? `B${btn}`) + (mods.length ? "+" + mods.join("+") : "");
  const pt = e.pointerType && e.pointerType !== "mouse" ? ` ${e.pointerType}` : "";
  emit(`${kind} ${b} #${detail}${pt} ${desc} @ (${Math.round(e.clientX ?? 0)},${Math.round(e.clientY ?? 0)})`);
}

export function onClick(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    logPointer("click", e);
  } catch {
    /* never throw */
  }
}
export function onDblClick(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    logPointer("dblclick", e);
  } catch {
    /* never throw */
  }
}
export function onContextMenu(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    logPointer("contextmenu", e, 2);
  } catch {
    /* never throw */
  }
}
export function onAuxClick(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    logPointer("auxclick", e);
  } catch {
    /* never throw */
  }
}

function splitterOf(el: TraceEl): TraceEl | null {
  let cur: TraceEl | null | undefined = el;
  for (let i = 0; cur && i < 4; i++, cur = cur.parentElement) {
    if (attr(cur, "role") === "separator") return cur;
    if (classesOf(cur).some((c) => /split|resize|gutter/i.test(c))) return cur;
  }
  return null;
}

export function onPointerDown(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const s = e.target ? splitterOf(e.target) : null;
    splitDrag = s ? { x: Math.round(e.clientX ?? 0), y: Math.round(e.clientY ?? 0), desc: describe(s) } : null;
  } catch {
    /* never throw */
  }
}

export function onPointerUp(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const d = splitDrag;
    splitDrag = null;
    if (d) emit(`drag ${d.desc} from (${d.x},${d.y}) to (${Math.round(e.clientX ?? 0)},${Math.round(e.clientY ?? 0)})`);
  } catch {
    /* never throw */
  }
}

export function onDragStart(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    emit(`dragstart ${describe(e.target)}`);
  } catch {
    /* never throw */
  }
}

export function onDrop(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const files = e.dataTransfer?.files;
    const n = files?.length ?? 0;
    const list: string[] = [];
    for (let i = 0; files && i < Math.min(n, 10); i++) {
      const f = files[i];
      list.push(`${f?.type || "?"}:${f?.size ?? 0}`); // type and size only, never the name
    }
    emit(`drop ${n} files${n ? ` [${list.join(", ")}${n > 10 ? ", …" : ""}]` : ""} on ${describe(e.target)}`);
  } catch {
    /* never throw */
  }
}

export function onKeyDown(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const key = e.key;
    if (typeof key !== "string" || e.isComposing || e.keyCode === 229 || key === "Process" || key === "Dead") return;
    if (MODIFIER_KEYS.has(key)) return;
    const el = e.target ?? null;
    const altGr = e.getModifierState?.("AltGraph") === true;
    const combo = (e.ctrlKey || e.altKey || e.metaKey) && !altGr;
    const printable = isPrintable(key);
    if (printable && !combo && el && isTextEntry(el)) {
      typing(el, 1, null); // count only
      return;
    }
    if (!combo && !printable && !NAMED_KEYS.has(key)) return;
    pushKey(`key ${formatKey(e)} on ${describe(el)}`, e.repeat === true);
  } catch {
    /* never throw */
  }
}

export function onCompositionEnd(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const n = Array.from(e.data ?? "").length;
    if (n > 0 && e.target) typing(e.target, n, null);
  } catch {
    /* never throw */
  }
}

export function onFocusIn(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const t = e.target;
    if (!t || t === lastFocus || typeof t.tagName !== "string") return;
    lastFocus = t;
    emit(`focus ${describe(t)}`);
  } catch {
    /* never throw */
  }
}

/** `input` event: text fields only record the length (never the value); the aggregated line is flushed on idle. */
export function onInput(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const t = e.target;
    if (!t || !isTextual(t)) return;
    const v = t.value;
    typing(t, 0, tagOf(t) !== "" && !isEditable(t) && typeof v === "string" ? v.length : null);
  } catch {
    /* never throw */
  }
}

/** `change` event: checkbox / radio / select / range / number / color / date ... record their value; secrets only "changed". */
export function onChange(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const t = e.target;
    if (!t) return;
    const tag = tagOf(t);
    if (tag !== "input" && tag !== "select" && tag !== "textarea") return;
    const type = tag === "input" ? inputType(t) : tag;
    if (isSecretish(t)) {
      emit(`changed in ${describe(t)}`);
      return;
    }
    const d = describe(t);
    if (type === "checkbox" || type === "radio") emit(`change ${type} checked=${t.checked === true} in ${d}`);
    else if (tag === "select") {
      const opts = t.options ? Array.from(t.options) : [];
      const sel = opts.filter((o) => o.selected);
      const chosen = sel.length ? sel : t.selectedIndex !== undefined && opts[t.selectedIndex] ? [opts[t.selectedIndex]!] : [];
      const val = chosen.map((o) => clip(String(o.value ?? ""), MAX_LABEL)).join("|") || clip(String(t.value ?? ""), MAX_LABEL);
      const text = chosen.map((o) => uiLabel(String(o.text ?? ""), MAX_LABEL)).filter(Boolean).join("|");
      emit(`change select value="${val}"${text ? ` text="${text}"` : ""} in ${d}`);
    } else if (type === "file") emit(`change file count=${t.files?.length ?? 0} in ${d}`);
    else if (type === "range" || type === "number" || type === "color" || /^(date|time|datetime-local|month|week)$/.test(type)) {
      emit(`change ${type} value=${clip(String(t.value ?? ""), 30)} in ${d}`);
    }
    // Text fields were already recorded through `input` (length only).
  } catch {
    /* never throw */
  }
}

function selectionLength(t: TraceEl | null | undefined): number {
  if (t && typeof t.selectionStart === "number" && typeof t.selectionEnd === "number" && t.selectionEnd !== t.selectionStart) {
    return Math.abs(t.selectionEnd - t.selectionStart);
  }
  const g = typeof getSelection === "function" ? getSelection() : null;
  return g && !g.isCollapsed ? g.toString().length : 0;
}

export function onPaste(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const len = e.clipboardData?.getData("text")?.length ?? 0;
    emit(`paste len=${len} in ${describe(e.target)}`);
  } catch {
    /* never throw */
  }
}
export function onCopy(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    emit(`copy len=${selectionLength(e.target)} in ${describe(e.target)}`);
  } catch {
    /* never throw */
  }
}
export function onCut(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    emit(`cut len=${selectionLength(e.target)} in ${describe(e.target)}`);
  } catch {
    /* never throw */
  }
}

export function onScroll(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    const t = e.target;
    if (!t) return;
    const el = t.documentElement ?? t; // a document scroll reports its root element
    debounce(el, 300, () => {
      emit(`scroll ${describe(el)} top=${Math.round(el.scrollTop ?? 0)} left=${Math.round(el.scrollLeft ?? 0)} of h=${Math.round(el.scrollHeight ?? 0)}`);
    });
  } catch {
    /* never throw */
  }
}

export function onWheel(e: TraceEvent): void {
  if (!levelEnabled("debug")) return;
  try {
    if (!e.ctrlKey) return; // only the zoom gesture
    wheelSum += e.deltaY ?? 0;
    const t = e.target;
    debounce("wheel", 300, () => {
      const sum = Math.round(wheelSum);
      wheelSum = 0;
      emit(`zoom-wheel dy=${sum} on ${describe(t)}`);
    });
  } catch {
    /* never throw */
  }
}

function viewportLine(): string {
  const w = globalThis as unknown as {
    innerWidth?: number; innerHeight?: number; devicePixelRatio?: number; screen?: { width?: number; height?: number };
  };
  return `viewport ${w.innerWidth}x${w.innerHeight} dpr=${w.devicePixelRatio} screen ${w.screen?.width}x${w.screen?.height}`;
}

export function onResize(): void {
  if (!levelEnabled("debug")) return;
  try {
    debounce("resize", 300, () => emit(viewportLine()));
  } catch {
    /* never throw */
  }
}

export function onSelectionChange(): void {
  if (!levelEnabled("debug")) return;
  try {
    debounce("selection", 500, () => {
      const g = typeof getSelection === "function" ? getSelection() : null;
      const len = g && !g.isCollapsed && g.rangeCount > 0 ? g.toString().length : 0; // length only, never the text
      if (len === 0) {
        if (hadSelection) emit("selection cleared");
        hadSelection = false;
        return;
      }
      hadSelection = true;
      const n = g?.anchorNode as TraceEl | null | undefined;
      const el = n && n.nodeType === 3 ? n.parentElement : n;
      emit(`selection len=${len} in ${describe(el)}`);
    });
  } catch {
    /* never throw */
  }
}

export function onPageEvent(name: string, detail = ""): void {
  if (!levelEnabled("debug")) return;
  try {
    if (name === "beforeunload" || name === "pagehide" || name === "visibilitychange") flushTrace();
    emit(`${name}${detail ? " " + detail : ""}`);
  } catch {
    /* never throw */
  }
}

// ---- install ------------------------------------------------------------------------------------------------------

/** Attach the capture listeners. Idempotent; a no-op outside a browser. */
export function installTrace(): void {
  if (installed) return;
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  installed = true;
  try {
    const on = (target: EventTarget, type: string, fn: (e: TraceEvent) => void, passive = false): void => {
      target.addEventListener(type, (ev) => fn(ev as unknown as TraceEvent), { capture: true, passive });
    };
    on(window, "click", onClick);
    on(window, "dblclick", onDblClick);
    on(window, "contextmenu", onContextMenu);
    on(window, "auxclick", onAuxClick);
    on(window, "pointerdown", onPointerDown, true);
    on(window, "pointerup", onPointerUp, true);
    on(window, "dragstart", onDragStart, true);
    on(window, "drop", onDrop);
    on(window, "keydown", onKeyDown);
    on(window, "compositionend", onCompositionEnd, true);
    on(window, "focusin", onFocusIn, true);
    on(window, "input", onInput, true);
    on(window, "change", onChange, true);
    on(window, "paste", onPaste, true);
    on(window, "copy", onCopy, true);
    on(window, "cut", onCut, true);
    on(document, "scroll", onScroll, true);
    on(window, "wheel", onWheel, true);
    window.addEventListener("resize", () => onResize(), { passive: true });
    document.addEventListener("selectionchange", () => onSelectionChange(), { passive: true });
    document.addEventListener("visibilitychange", () => onPageEvent("visibilitychange", String(document.visibilityState)));
    document.addEventListener("fullscreenchange", () => onPageEvent("fullscreen", document.fullscreenElement ? "on" : "off"));
    window.addEventListener("focus", () => onPageEvent("window focus"));
    window.addEventListener("blur", () => onPageEvent("window blur"));
    window.addEventListener("online", () => onPageEvent("network online"));
    window.addEventListener("offline", () => onPageEvent("network offline"));
    window.addEventListener("beforeunload", () => onPageEvent("beforeunload"));
    window.addEventListener("pagehide", (ev) => onPageEvent("pagehide", `persisted=${(ev as PageTransitionEvent).persisted === true}`));
    if (levelEnabled("debug")) emit(viewportLine());
  } catch {
    /* never throw */
  }
}
