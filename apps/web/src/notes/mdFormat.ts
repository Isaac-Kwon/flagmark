// Markdown formatting commands for the notes editor (toolbar, shortcuts, Edit menu). DOM-free and editor-free
// (unit tested in test/md-format.test.ts): given the note text and the selection, compute ONE replacement that
// both editors (textarea and CodeMirror) apply as a single undoable edit, so plain and formatted mode stay
// byte-identical for the same commands.
//
//   * Inline kinds toggle a delimiter pair around the selection: **bold**, *italic*, ~~strike~~, `code`.
//     Inside an existing span of that kind the span is unwrapped; an empty caret inside a word wraps the word;
//     an empty caret elsewhere inserts an empty pair with the caret between the delimiters.
//   * Line kinds toggle a line prefix on every selected line: "## " heading, "- " bullet, "1. " numbered.
//   * Fenced code lines and quote head lines (§4.3) are never touched: changing them would alter quoted PDF
//     text or turn a quote block into plain text.
// Span detection is a light CommonMark approximation (code spans first, then ~~, **, *); good enough to decide
// toggling and the toolbar's pressed state. The rendering itself comes from @lezer/markdown (livePreview.ts).
import { fenceMask, parseNote, splitLines } from "@pdf-reviewer/core";

export type InlineFormat = "bold" | "italic" | "strike" | "code";
export type LineFormat = "heading" | "bullet" | "numbered" | "task" | "quote";
/** "check" flips the boxes of the selected task items ([ ] <-> [x]); the other kinds toggle a format. */
export type FormatKind = InlineFormat | LineFormat | "check";

export const INLINE_FORMATS: readonly InlineFormat[] = ["bold", "italic", "strike", "code"];
export const LINE_FORMATS: readonly LineFormat[] = ["heading", "bullet", "numbered", "task", "quote"];

export interface Sel {
  from: number;
  to: number;
}

/** Replace [from, to) with `insert`, then select [selFrom, selTo) (offsets in the new text). */
export interface FormatEdit {
  from: number;
  to: number;
  insert: string;
  selFrom: number;
  selTo: number;
}

const DELIM: Record<Exclude<InlineFormat, "code">, string> = { bold: "**", italic: "*", strike: "~~" };

/** An inline span on one line: [from, to) includes the delimiters (`open` / `close` characters long). */
export interface Span {
  kind: InlineFormat;
  from: number;
  to: number;
  open: number;
  close: number;
}

/** Inline spans of one line (offsets within the line). */
export function inlineSpans(line: string): Span[] {
  const spans: Span[] = [];
  // 1. Code spans: a backtick run closed by a run of the same length (CommonMark).
  const masked = line.split("");
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      i++;
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n++;
    let j = i + n;
    let close = -1;
    while (j < line.length) {
      if (line[j] !== "`") {
        j++;
        continue;
      }
      let m = 0;
      while (line[j + m] === "`") m++;
      if (m === n) {
        close = j;
        break;
      }
      j += m;
    }
    if (close < 0) {
      i += n;
      continue;
    }
    spans.push({ kind: "code", from: i, to: close + n, open: n, close: n });
    for (let k = i; k < close + n; k++) masked[k] = "\0";
    i = close + n;
  }
  // 2. Delimiter spans outside code spans. Matched delimiters are masked so ** is not re-read as two *.
  const scan = (re: RegExp, kind: InlineFormat, len: number) => {
    const s = masked.join("");
    for (const m of s.matchAll(re)) {
      const from = m.index!;
      const to = from + m[0].length;
      spans.push({ kind, from, to, open: len, close: len });
      for (let k = 0; k < len; k++) masked[from + k] = masked[to - 1 - k] = "\0";
    }
  };
  scan(/~~(?=[^\s~])(?:[^\0]*?[^\s~\0])?~~/g, "strike", 2);
  scan(/(\*\*|__)(?=[^\s*_\0])(?:[^\0]*?[^\s\0])??\1/g, "bold", 2);
  scan(/(?<![*\w])\*(?=[^\s*\0])(?:[^*\0]*?[^\s*\0])?\*(?!\*)|(?<![_\w])_(?=[^\s_\0])(?:[^_\0]*?[^\s_\0])?_(?![_\w])/g, "italic", 1);
  return spans.sort((a, b) => a.from - b.from || b.to - a.to);
}

interface LineInfo {
  lines: string[];
  starts: number[];
  /** Lines the commands never change (fenced code, quote head lines). */
  locked: boolean[];
}

function lineInfo(text: string): LineInfo {
  const lines = splitLines(text);
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }
  const locked = fenceMask(lines);
  try {
    for (const q of parseNote(text).quotes) locked[q.headLine] = true;
  } catch {
    /* malformed note: fences are enough */
  }
  return { lines, starts, locked };
}

function lineOf(info: LineInfo, pos: number): number {
  let lo = 0;
  let hi = info.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (info.starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Selected lines [first, last]; a selection ending at a line start does not include that line. */
function selLines(info: LineInfo, sel: Sel): [number, number] {
  const a = lineOf(info, sel.from);
  let b = lineOf(info, sel.to);
  if (b > a && info.starts[b] === sel.to) b--;
  return [a, b];
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/** Map a position through the removal of [at, at + len). */
const mapRemove = (pos: number, at: number, len: number) => (pos <= at ? pos : pos - Math.min(len, pos - at));

/** Toggle an inline kind on line `line` for the selection [a, b] (line offsets). */
function toggleInlineOnLine(line: string, a: number, b: number, kind: InlineFormat, forceWrap: boolean | null) {
  const spans = inlineSpans(line).filter((s) => s.kind === kind);
  const inside = spans.find((s) => s.from <= a && b <= s.to);
  if (inside && forceWrap !== true) {
    const closeAt = inside.to - inside.close;
    const out = line.slice(0, inside.from) + line.slice(inside.from + inside.open, closeAt) + line.slice(inside.to);
    const map = (p: number) => mapRemove(mapRemove(p, closeAt, inside.close), inside.from, inside.open);
    return { line: out, a: map(a), b: map(b), changed: true };
  }
  if (forceWrap === false) return { line, a, b, changed: false };
  if (a === b) {
    let s = a;
    let e = a;
    while (s > 0 && WORD.test(line[s - 1])) s--;
    while (e < line.length && WORD.test(line[e])) e++;
    if (s < a && a < e) return wrap(line, s, e, a, a, kind);
    const d = kind === "code" ? "`" : DELIM[kind];
    return { line: line.slice(0, a) + d + d + line.slice(a), a: a + d.length, b: a + d.length, changed: true };
  }
  // Delimiters must hug the text: leave surrounding whitespace outside.
  let s = a;
  let e = b;
  while (s < e && /\s/.test(line[s])) s++;
  while (e > s && /\s/.test(line[e - 1])) e--;
  if (s === e) return { line, a, b, changed: false };
  return wrap(line, s, e, s, e, kind);
}

function wrap(line: string, s: number, e: number, selA: number, selB: number, kind: InlineFormat) {
  // Same-kind spans fully inside the range are merged into the new one (their delimiters dropped).
  let inner = line.slice(s, e);
  let shiftA = selA - s;
  let shiftB = selB - s;
  const nested = inlineSpans(inner)
    .filter((x) => x.kind === kind)
    .sort((x, y) => y.from - x.from);
  for (const x of nested) {
    const closeAt = x.to - x.close;
    inner = inner.slice(0, x.from) + inner.slice(x.from + x.open, closeAt) + inner.slice(x.to);
    shiftA = mapRemove(mapRemove(shiftA, closeAt, x.close), x.from, x.open);
    shiftB = mapRemove(mapRemove(shiftB, closeAt, x.close), x.from, x.open);
  }
  let open: string;
  let close: string;
  if (kind === "code") {
    let longest = 0;
    for (const m of inner.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
    const ticks = "`".repeat(longest + 1);
    const pad = longest > 0 ? " " : "";
    open = ticks + pad;
    close = pad + ticks;
  } else open = close = DELIM[kind];
  const out = line.slice(0, s) + open + inner + close + line.slice(e);
  return { line: out, a: s + open.length + shiftA, b: s + open.length + shiftB, changed: true };
}

const PREFIX_RE = /^( {0,3})(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d{1,9}[.)][ \t]+)?/;

function prefixKind(p: string | undefined): LineFormat | null {
  if (!p) return null;
  if (p[0] === "#") return "heading";
  if (p[0] === ">") return "quote";
  if (/^\d/.test(p)) return "numbered";
  return /\[[ xX]\]/.test(p) ? "task" : "bullet";
}

/** Flip [ ] <-> [x] on the task items among `lines`: all checked -> uncheck all, otherwise check all. */
function toggleChecks(text: string, info: LineInfo, lines: number[], sel: Sel): FormatEdit | null {
  const boxes: number[] = [];
  for (const l of lines) {
    const m = LIST_ITEM_RE.exec(info.lines[l]);
    if (m?.[6]) boxes.push(info.starts[l] + m[0].lastIndexOf("[") + 1);
  }
  if (boxes.length === 0) return null;
  const allChecked = boxes.every((p) => text[p] !== " ");
  const from = boxes[0];
  const to = boxes[boxes.length - 1] + 1;
  const chars = text.slice(from, to).split("");
  for (const p of boxes) chars[p - from] = allChecked ? " " : "x";
  // One character for one: the selection stays where it was.
  return { from, to, insert: chars.join(""), selFrom: sel.from, selTo: sel.to };
}

/** Minimal single replacement turning `before` (= text[from, from + before.length)) into `after`. */
function minimalEdit(from: number, before: string, after: string, selFrom: number, selTo: number): FormatEdit | null {
  if (before === after) return null;
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  return { from: from + p, to: from + before.length - q, insert: after.slice(p, after.length - q), selFrom, selTo };
}

/**
 * The edit for `kind` on `text` with selection `sel`, or null when nothing changes (e.g. the selection is
 * inside a quote block or fenced code).
 */
export function applyFormat(text: string, sel: Sel, kind: FormatKind): FormatEdit | null {
  const from = Math.max(0, Math.min(sel.from, sel.to, text.length));
  const to = Math.min(text.length, Math.max(sel.from, sel.to));
  const info = lineInfo(text);
  const [first, last] = selLines(info, { from, to });
  const editable: number[] = [];
  for (let l = first; l <= last; l++) if (!info.locked[l]) editable.push(l);
  if (editable.length === 0) return null;
  if (kind === "check") return toggleChecks(text, info, editable, { from, to });

  const regionFrom = info.starts[first];
  const regionTo = info.starts[last] + info.lines[last].length;
  const out = info.lines.slice(first, last + 1);
  // Selection mapped line by line: [lineIndex, column] for both ends.
  let selA = { l: lineOf(info, from), c: from - info.starts[lineOf(info, from)] };
  let selB = { l: lineOf(info, to), c: to - info.starts[lineOf(info, to)] };

  if ((INLINE_FORMATS as readonly string[]).includes(kind)) {
    const k = kind as InlineFormat;
    const parts = editable.map((l) => {
      const line = info.lines[l];
      const a = l === selA.l ? selA.c : 0;
      const b = l === selB.l ? selB.c : line.length;
      return { l, a, b };
    });
    // Multi-line: unwrap only when every non-blank part already has the format; otherwise wrap them all.
    const multi = parts.length > 1 || first !== last;
    const nonBlank = parts.filter((p) => info.lines[p.l].slice(p.a, p.b).trim() !== "");
    let force: boolean | null = null;
    if (multi) {
      const all = nonBlank.length > 0 && nonBlank.every((p) => inlineSpans(info.lines[p.l]).some((s) => s.kind === k && s.from <= p.a && p.b <= s.to));
      force = !all;
    }
    const a0 = selA;
    const b0 = selB;
    for (const p of multi ? nonBlank : parts) {
      const r = toggleInlineOnLine(info.lines[p.l], p.a, p.b, k, force);
      if (!r.changed) continue;
      out[p.l - first] = r.line;
      // The part bounds are the selection ends on the first / last line, so r.a / r.b are the mapped ends.
      if (p.l === a0.l) selA = { l: p.l, c: r.a };
      if (p.l === b0.l) selB = { l: p.l, c: r.b };
    }
  } else {
    const k = kind as LineFormat;
    const lines = editable.filter((l) => info.lines[l].trim() !== "" || editable.length === 1);
    const all = lines.every((l) => prefixKind(PREFIX_RE.exec(info.lines[l])![2]) === k);
    let n = 1;
    for (const l of lines) {
      const line = info.lines[l];
      const m = PREFIX_RE.exec(line)!;
      const indent = m[1];
      const oldLen = m[0].length;
      let prefix = "";
      if (!all) prefix = k === "heading" ? "## " : k === "bullet" ? "- " : k === "task" ? "- [ ] " : k === "quote" ? "> " : `${n++}. `;
      // Keep the indentation of list items; headings start at the margin.
      const lead = k === "heading" && !all ? "" : indent;
      const next = lead + prefix + line.slice(oldLen);
      out[l - first] = next;
      const delta = next.length - line.length;
      const mapCol = (c: number) => (c <= oldLen ? Math.min(next.length, lead.length + prefix.length + Math.max(0, c - oldLen)) : c + delta);
      if (l === selA.l) selA = { l, c: mapCol(selA.c) };
      if (l === selB.l) selB = { l, c: mapCol(selB.c) };
    }
  }

  const after = out.join("\n");
  const before = text.slice(regionFrom, regionTo);
  if (after === before) return null;
  const startOf = (l: number) => {
    let off = regionFrom;
    for (let i = first; i < l; i++) off += out[i - first].length + 1;
    return off;
  };
  const selFrom = startOf(selA.l) + selA.c;
  const selTo = startOf(selB.l) + selB.c;
  return minimalEdit(regionFrom, before, after, selFrom, selTo);
}

/** A list item line: indent, bullet ("-", "*", "+") or number + delimiter, spacing, optional task box. */
const LIST_ITEM_RE = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;

/**
 * Enter on a list item (both editors, plain Enter only): continue the list on the next line ("- " / "2. ",
 * a task box comes back unchecked) and renumber the numbered items that follow. Enter on an item with no
 * content ends the list instead: the marker is removed and no line is added. Returns null when Enter should
 * just insert a newline (not a list line, caret inside the marker, fenced code / quote head line).
 */
export function continueList(text: string, sel: Sel): FormatEdit | null {
  const from = Math.max(0, Math.min(sel.from, sel.to, text.length));
  const to = Math.min(text.length, Math.max(sel.from, sel.to));
  const info = lineInfo(text);
  const l = lineOf(info, from);
  if (info.locked[l] || lineOf(info, to) !== l) return null;
  const line = info.lines[l];
  const start = info.starts[l];
  const col = from - start;
  // Free quote line ("> text" / "| text", not a table row): continue with the same marker; an empty one ends it.
  const q = /^[ \t]{0,3}(?:(?:>[ \t]?)+|\|[ \t])/.exec(line);
  if (q && !(q[0].trimEnd().endsWith("|") && line.includes("|", q[0].length))) {
    if (col < q[0].length) return null;
    if (line.slice(q[0].length).trim() === "" && to - start === line.length && col === q[0].length) {
      return { from: start, to: start + line.length, insert: "", selFrom: start, selTo: start };
    }
    const marker = /\s$/.test(q[0]) ? q[0] : q[0] + " ";
    const rest = text.slice(to, start + line.length);
    const insert = text.slice(start, from) + "\n" + marker + rest;
    const caret = from + 1 + marker.length;
    return minimalEdit(start, text.slice(start, start + line.length), insert, caret, caret) ?? null;
  }
  const m = LIST_ITEM_RE.exec(line);
  if (!m) return null;
  if (col < m[0].length) return null;
  const [, indent, bullet, num, delim, space, task] = m;

  // Empty item: end the list (drop the marker, keep the caret on the now empty line).
  if (line.slice(m[0].length).trim() === "" && to - start === line.length && col === m[0].length) {
    return { from: start, to: start + line.length, insert: "", selFrom: start, selTo: start };
  }

  const n = num ? Number(num) : 0;
  const nextPrefix = indent + (bullet ?? `${n + 1}${delim}`) + space + (task ? "[ ] " : "");
  const rest = text.slice(to, start + line.length);
  let insert = text.slice(start, from) + "\n" + nextPrefix + rest;
  let end = start + line.length;
  // Renumber the numbered siblings that follow (same indent, contiguous).
  if (num) {
    let k = n + 2;
    for (let j = l + 1; j < info.lines.length && !info.locked[j]; j++) {
      const s = /^([ \t]*)(\d{1,9})([.)])([ \t]+)/.exec(info.lines[j]);
      if (!s || s[1] !== indent || s[3] !== delim) break;
      insert += "\n" + indent + k++ + info.lines[j].slice(s[1].length + s[2].length);
      end = info.starts[j] + info.lines[j].length;
    }
  }
  const caret = from + 1 + nextPrefix.length;
  return minimalEdit(start, text.slice(start, end), insert, caret, caret) ?? null;
}

/** Formats active at the selection (toolbar pressed state). */
export function activeFormats(text: string, sel: Sel): Set<FormatKind> {
  const out = new Set<FormatKind>();
  const from = Math.max(0, Math.min(sel.from, sel.to, text.length));
  const to = Math.min(text.length, Math.max(sel.from, sel.to));
  const info = lineInfo(text);
  const l = lineOf(info, from);
  if (info.locked[l]) return out;
  const line = info.lines[l];
  const pk = prefixKind(PREFIX_RE.exec(line)![2]);
  if (pk) out.add(pk);
  if (lineOf(info, to) !== l) return out;
  const a = from - info.starts[l];
  const b = to - info.starts[l];
  for (const s of inlineSpans(line)) {
    // The caret counts as inside between the delimiters (not on the outer edges).
    if (s.from + s.open <= a && b <= s.to - s.close) out.add(s.kind);
  }
  return out;
}

export interface FormatKeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * The format kind for a keydown inside the editor, or null (specs shown in menus: menu/shortcuts.ts). Letters by `event.key` (layout independent), with
 * `event.code` as the fallback for IME / non-Latin input (§6); digits always by `event.code` (Shift changes the
 * character).
 */
export function formatForKey(e: FormatKeyLike, mac: boolean): FormatKind | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  if (e.key === "Enter") return e.shiftKey ? null : "check";
  if (e.shiftKey) {
    if (e.code === "Digit9") return "task";
    if (e.code === "Digit8") return "bullet";
    if (e.code === "Digit7") return "numbered";
    if (e.code === "Period") return "quote";
  }
  let k = e.key.length === 1 && /^[a-zA-Z]$/.test(e.key) ? e.key.toLowerCase() : "";
  if (!k) {
    const m = /^Key([A-Z])$/.exec(e.code);
    if (m) k = m[1].toLowerCase();
  }
  if (e.shiftKey) return k === "x" ? "strike" : null;
  if (k === "b") return "bold";
  if (k === "i") return "italic";
  if (k === "e") return "code";
  return null;
}
