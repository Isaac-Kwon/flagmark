// Formatted full view model (§8 full view + §8.1 live preview). DOM-free and CodeMirror-free (unit tested in
// test/full-view.test.ts): reuses the per-page live-preview model (computeLivePreview) on every section body of
// the exported review, so quote cards, headings, emphasis and code look the same as in the Formatted editor.
// The view is read-only, so everything is rendered (no cursor keeps a line raw). Page boundaries (`---` + `[Np]`)
// become page heading widgets; the `---` before the export history becomes a plain rule.
import { fullViewSections, type FullViewSection } from "../notes/fullViewSections";
import { computeLivePreview, type CardSpec, type InlineSpec } from "./livePreview";
import type { TagDef } from "../notes/tags";

export interface FullViewCard extends CardSpec {
  /** Page the quote belongs to (its section's page). */
  page: number;
}

export interface FullViewPreview {
  sections: FullViewSection[];
  /** Page heading widgets: replace [from, to) = the `---` line through the end of the `[Np]` line. */
  pageHeads: Array<{ page: number; from: number; to: number }>;
  /** Plain rules: replace [from, to) = the `---` line before `## Export history`. */
  rules: Array<{ from: number; to: number }>;
  cards: FullViewCard[];
  /** Inline / line specs with offsets in the full text. */
  inline: InlineSpec[];
}

function shift(s: InlineSpec, d: number): InlineSpec {
  return s.type === "line" ? { ...s, at: s.at + d } : { ...s, from: s.from + d, to: s.to + d };
}

/** End of the line that starts at or before `pos` (exclusive of its newline). */
function lineEnd(text: string, from: number): number {
  const nl = text.indexOf("\n", from);
  return nl < 0 ? text.length : nl;
}

export function computeFullViewPreview(text: string, tags: readonly TagDef[] = []): FullViewPreview {
  const sections = fullViewSections(text);
  const out: FullViewPreview = { sections, pageHeads: [], rules: [], cards: [], inline: [] };
  for (const s of sections) {
    if (s.kind === "page") {
      // `---\n[Np]` -> one heading widget (both lines; the marker line ends just before bodyFrom's newline).
      out.pageHeads.push({ page: s.page!, from: s.from, to: lineEnd(text, lineEnd(text, s.from) + 1) });
    } else if (s.kind === "history") {
      out.rules.push({ from: s.from, to: lineEnd(text, s.from) });
    }
    // Body without the section's trailing newline (the blank separator line stays plain).
    let end = s.to;
    if (end > s.bodyFrom && text[end - 1] === "\n") end--;
    if (end <= s.bodyFrom) continue;
    const body = text.slice(s.bodyFrom, end);
    const lp = computeLivePreview(body, [], tags);
    const d = s.bodyFrom;
    if (s.kind === "page") for (const c of lp.cards) out.cards.push({ ...c, from: c.from + d, to: c.to + d, page: s.page! });
    for (const i of lp.inline) out.inline.push(shift(i, d));
  }
  return out;
}
