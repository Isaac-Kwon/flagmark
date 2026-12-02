// Tab / Shift+Tab in the notes editor (DOM-free): the edit is computed here and applied by the editor as one undo step,
// so plain and formatted mode produce the same text.
import type { FormatEdit, Sel } from "./mdFormat";

/** A list item (`- `, `* `, `+ `, `1. `, `1) `, task boxes included) or a `> ` quote line. */
const LIST_OR_QUOTE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]|>)/;

interface Line {
  start: number;
  text: string;
  /** Characters added (> 0) or removed (< 0) at the line start. */
  delta: number;
}

/** Characters to remove from the start of `text` for one outdent level (a leading tab counts as one level). */
function outdentWidth(text: string, size: number): number {
  if (text.startsWith("\t")) return 1;
  let n = 0;
  while (n < size && text[n] === " ") n++;
  return n;
}

/**
 * Edit for Tab (`outdent` false) or Shift+Tab (true) with selection `sel`, indent width `size`.
 * Null when nothing changes (e.g. outdenting lines without leading spaces).
 */
export function indentEdit(text: string, sel: Sel, size: 2 | 4, outdent: boolean): FormatEdit | null {
  const from = Math.max(0, Math.min(sel.from, sel.to, text.length));
  const to = Math.max(from, Math.min(Math.max(sel.from, sel.to), text.length));
  const caret = from === to;
  const pad = " ".repeat(size);

  // Tab with a caret outside list/quote lines: plain insertion of spaces (replaces nothing).
  const firstStart = text.lastIndexOf("\n", from - 1) + 1;
  if (!outdent && caret) {
    let end = text.indexOf("\n", from);
    if (end < 0) end = text.length;
    if (!LIST_OR_QUOTE.test(text.slice(firstStart, end))) {
      return { from, to: from, insert: pad, selFrom: from + size, selTo: from + size };
    }
  }

  // Touched lines: those holding the selection; a selection ending at a line start does not touch that line.
  const lastPos = !caret && to > from && text[to - 1] === "\n" ? to - 1 : to;
  let blockEnd = text.indexOf("\n", lastPos);
  if (blockEnd < 0) blockEnd = text.length;
  const lines: Line[] = [];
  let pos = firstStart;
  while (pos <= blockEnd) {
    let e = text.indexOf("\n", pos);
    if (e < 0 || e > blockEnd) e = blockEnd;
    const lineText = text.slice(pos, e);
    let delta = 0;
    if (outdent) delta = -outdentWidth(lineText, size);
    else if (lineText.length > 0 || caret) delta = size;
    lines.push({ start: pos, text: lineText, delta });
    pos = e + 1;
  }
  if (lines.every((l) => l.delta === 0)) return null;

  let block = "";
  lines.forEach((l, i) => {
    const body = l.delta > 0 ? pad + l.text : l.text.slice(-l.delta);
    block += (i ? "\n" : "") + body;
  });

  const map = (p: number, isFrom: boolean): number => {
    let shift = 0;
    for (const l of lines) {
      if (l.delta === 0 || p < l.start) continue;
      if (l.delta > 0) {
        // The selection start at a line start keeps covering the new indent; a caret moves with the line.
        if (l.start < p || (l.start === p && (caret || !isFrom))) shift += l.delta;
      } else if (p > l.start) {
        shift -= Math.min(-l.delta, p - l.start);
      }
    }
    return p + shift;
  };

  return { from: firstStart, to: blockEnd, insert: block, selFrom: map(from, true), selTo: map(to, false) };
}
