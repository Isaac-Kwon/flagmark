// Live preview model for the pretty editor (§8.1). DOM-free and CodeMirror-free (unit tested): computes WHAT
// to decorate; editor-cm/CodeMirrorEditor.ts turns it into CM6 decorations. The text itself is never changed.
//
//   * Quote blocks (§4.3, parsed by core parseNote: head line + fence + optional latex fence) become one card
//     each, unless a selection touches the block (then it is shown raw for editing).
//   * Semi-WYSIWYG: emphasis, strong emphasis, ~~strikethrough~~, inline code and list markers are rendered
//     (markers hidden) unless a selection touches that element itself, so only the span being edited shows its
//     raw Markdown; a heading shows its "## " while a selection is on its line.
//   * Review tags (notes/tags.ts): a "[label]" from the tag list becomes a coloured chip (brackets hidden) or
//     coloured text; while a selection touches it, it stays coloured with its brackets shown. Not inside code.
// Inline syntax comes from @lezer/markdown (CommonMark + GFM strikethrough, same fence rules as the core parser).
import { Strikethrough, TaskList, parser as baseParser } from "@lezer/markdown";

const parser = baseParser.configure([Strikethrough, TaskList]);
import { parseNote, type QuoteHead } from "@pdf-reviewer/core";
import { findTags, tagCss, type TagDef } from "../notes/tags";

export interface SelRange {
  from: number;
  to: number;
}

export interface CardSpec {
  /** Offset of the head line start / end of the block's last line (exclusive of its newline). */
  from: number;
  to: number;
  /** 0-based line indices (head line, last line of the block). */
  headLine: number;
  endLine: number;
  head: QuoteHead;
  /** Quote text (fence content). */
  text: string;
  latex?: string;
}

export type InlineSpec =
  /** Hide [from, to) (Markdown markers). */
  | { type: "hide"; from: number; to: number }
  /** Replace a bullet list marker [from, to) with a bullet glyph. */
  | { type: "bullet"; from: number; to: number }
  /** Mark [from, to) with a CSS class. */
  | { type: "mark"; from: number; to: number; cls: string }
  /**
   * Task list item ("- [ ] " / "- [x] "): replace [from, to) (bullet marker through the box and its space; for an
   * ordered item only the box) with a checkbox.
   */
  | { type: "task"; from: number; to: number; checked: boolean }
  /** Line decoration (class) for the line starting at `at`. */
  | { type: "line"; at: number; cls: string }
  /** Review tag: colour [from, to) (`color` is a validated CSS colour); chip = pill look (brackets hidden separately). */
  | { type: "tag"; from: number; to: number; color: string; chip: boolean };

export interface LivePreview {
  cards: CardSpec[];
  inline: InlineSpec[];
}

/** Start offset of every line ("\n" separated). */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}

/** 0-based line index containing offset `pos` (binary search over `starts`). */
export function lineAt(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Quote blocks of a note as card ranges (all of them, regardless of the cursor). */
export function quoteCards(text: string): CardSpec[] {
  const st = parseNote(text);
  const starts = lineStarts(text);
  return st.quotes.map((q) => ({
    from: starts[q.headLine],
    to: starts[q.endLine] + st.lines[q.endLine].length,
    headLine: q.headLine,
    endLine: q.endLine,
    head: q.head,
    text: q.fence.content,
    latex: q.latex?.content,
  }));
}

const touches = (s: SelRange, from: number, to: number) => s.from <= to && s.to >= from;

/** Inline elements rendered in place: lezer node name -> CSS class and the child node holding the markers. */
const INLINE: Record<string, { cls: string; mark: string }> = {
  Emphasis: { cls: "cm-md-em", mark: "EmphasisMark" },
  StrongEmphasis: { cls: "cm-md-strong", mark: "EmphasisMark" },
  Strikethrough: { cls: "cm-md-strike", mark: "StrikethroughMark" },
  InlineCode: { cls: "cm-md-code", mark: "CodeMark" },
};

/** Nodes whose text never holds a review tag. */
const NO_TAG = new Set(["InlineCode", "FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "TaskMarker", "URL", "Autolink"]);

/**
 * Compute the live preview for `text` given the editor selections (empty list = editor not focused: render
 * everything) and the review tags in effect.
 */
export function computeLivePreview(text: string, selections: SelRange[], tags: readonly TagDef[] = []): LivePreview {
  const starts = lineStarts(text);
  const allCards = quoteCards(text);
  const cards = allCards.filter((c) => !selections.some((s) => touches(s, c.from, c.to)));

  // Lines that must stay raw: cursor lines and every line of a (rendered or expanded) quote block.
  const raw = new Set<number>();
  for (const s of selections) {
    const a = lineAt(starts, s.from);
    const b = lineAt(starts, s.to);
    for (let l = a; l <= b; l++) raw.add(l);
  }
  const allCardLines = new Set<number>();
  for (const c of allCards) for (let l = c.headLine; l <= c.endLine; l++) allCardLines.add(l);
  for (const l of allCardLines) raw.add(l);
  const cardSpan = (from: number, to: number) => {
    const a = lineAt(starts, from);
    const b = lineAt(starts, Math.max(from, to - 1));
    for (let l = a; l <= b; l++) if (allCardLines.has(l)) return true;
    return false;
  };
  const rawSpan = (from: number, to: number) => {
    const a = lineAt(starts, from);
    const b = lineAt(starts, Math.max(from, to - 1));
    for (let l = a; l <= b; l++) if (raw.has(l)) return true;
    return false;
  };

  const inline: InlineSpec[] = [];
  const noTag: SelRange[] = [];
  const tree = parser.parse(text);
  tree.iterate({
    enter(n) {
      const name = n.name;
      const heading = /^ATXHeading([1-6])$/.exec(name);
      if (heading) {
        if (rawSpan(n.from, n.to)) return false;
        const line = lineAt(starts, n.from);
        inline.push({ type: "line", at: starts[line], cls: `cm-md-h${heading[1]}` });
        n.node.getChildren("HeaderMark").forEach((m, i) => {
          if (i === 0) {
            // Opening sequence: hide "## " including the following space.
            const to = text[m.to] === " " || text[m.to] === "\t" ? m.to + 1 : m.to;
            if (to > m.from) inline.push({ type: "hide", from: m.from, to });
          } else {
            // Closing sequence: hide it with the whitespace before it.
            let from = m.from;
            while (from > n.from && (text[from - 1] === " " || text[from - 1] === "\t")) from--;
            if (m.to > from) inline.push({ type: "hide", from, to: m.to });
          }
        });
        return true;
      }
      const inlineKind = INLINE[name];
      if (inlineKind) {
        if (cardSpan(n.from, n.to)) return false;
        // Only the element a selection touches (edges included, so typing at either end keeps it raw) shows its
        // markers; nested elements inside it are still considered on their own.
        if (!selections.some((s) => touches(s, n.from, n.to))) {
          inline.push({ type: "mark", from: n.from, to: n.to, cls: inlineKind.cls });
          for (const m of n.node.getChildren(inlineKind.mark)) if (m.to > m.from) inline.push({ type: "hide", from: m.from, to: m.to });
        }
        return name !== "InlineCode";
      }
      if (name === "ListMark") {
        const list = n.node.parent?.parent?.name;
        const task = n.node.nextSibling?.name === "Task" ? n.node.nextSibling.getChild("TaskMarker") : null;
        if (task) {
          // Checkbox item: "- [ ] " becomes one checkbox (raw while a selection touches the marker or the box).
          const end = /[ \t]/.test(text[task.to] ?? "") ? task.to + 1 : task.to;
          if (cardSpan(n.from, end) || selections.some((s) => touches(s, n.from, end))) return false;
          const checked = /x/i.test(text.slice(task.from, task.to));
          const from = list === "BulletList" ? n.from : task.from;
          if (list !== "BulletList") inline.push({ type: "mark", from: n.from, to: n.to, cls: "cm-md-olmark" });
          inline.push({ type: "task", from, to: end, checked });
          const body = n.node.nextSibling!;
          if (checked && body.to > end) inline.push({ type: "mark", from: end, to: body.to, cls: "cm-md-task-done" });
          return false;
        }
        // The marker (and the space after it) shows raw only while a selection touches it.
        if (cardSpan(n.from, n.to) || selections.some((s) => touches(s, n.from, n.to + 1))) return false;
        if (list === "BulletList") inline.push({ type: "bullet", from: n.from, to: n.to });
        else inline.push({ type: "mark", from: n.from, to: n.to, cls: "cm-md-olmark" });
        return false;
      }
      if (name === "FencedCode" || name === "CodeBlock") {
        // Plain code blocks (not quote fences, which are cards) render as a code view: every line gets the
        // code background; for fenced blocks the ``` markers are hidden unless a selection touches the block
        // (then the raw fences stay visible for editing) and the info string shows as a small label.
        const a = lineAt(starts, n.from);
        const b = lineAt(starts, Math.max(n.from, n.to - 1));
        for (let l = a; l <= b; l++) if (allCardLines.has(l)) return false;
        for (let l = a; l <= b; l++) {
          const pos = l === a ? " cm-md-codeblock-first" : "";
          const last = l === b ? " cm-md-codeblock-last" : "";
          inline.push({ type: "line", at: starts[l], cls: `cm-md-codeblock${pos}${last}` });
        }
        if (name === "FencedCode" && !selections.some((s) => touches(s, n.from, n.to))) {
          for (const m of n.node.getChildren("CodeMark")) if (m.to > m.from) inline.push({ type: "hide", from: m.from, to: m.to });
          for (const info of n.node.getChildren("CodeInfo"))
            if (info.to > info.from) inline.push({ type: "mark", from: info.from, to: info.to, cls: "cm-md-codeinfo" });
        }
        return false;
      }
      if (name === "HTMLBlock" || name === "CommentBlock") return false;
      return true;
    },
  });
  const matches = findTags(text, tags);
  if (matches.length)
    tree.iterate({
      enter(n) {
        if (!NO_TAG.has(n.name)) return true;
        noTag.push({ from: n.from, to: n.to });
        return false;
      },
    });
  for (const m of matches) {
    if (cardSpan(m.from, m.to) || noTag.some((r) => r.from < m.to && r.to > m.from)) continue;
    const color = tagCss(m.tag.color);
    const editing = selections.some((s) => touches(s, m.from, m.to));
    if (m.tag.style === "chip" && !editing) {
      inline.push({ type: "hide", from: m.from, to: m.from + 1 });
      inline.push({ type: "tag", from: m.from + 1, to: m.to - 1, color, chip: true });
      inline.push({ type: "hide", from: m.to - 1, to: m.to });
    } else {
      inline.push({ type: "tag", from: m.from, to: m.to, color, chip: false });
    }
  }
  return { cards, inline };
}
