// Full view section model (§8 "전체 보기"): splits the exported review text (§4.1, exactly what copy/save would
// produce) into its header, page sections and export history, with character offsets. DOM-free and
// CodeMirror-free (unit tested in test/full-view.test.ts); used by the Markdown and Formatted full views for
// "go to page", current-page highlighting and scroll-to-page.
//
// Boundaries follow the core parser (parseReview): a `---` line outside fenced code followed by a `[Np]` marker
// line starts page N, `---` followed by `## Export history` starts the history. The exporter escapes notes so
// that both always agree (normalizeNoteLines).
import { fenceMask, isHistoryHeading, isRuleLine, matchPageMarker } from "@pdf-reviewer/core";

export interface FullViewSection {
  kind: "header" | "page" | "history";
  /** Page number for `page` sections, null otherwise. */
  page: number | null;
  /** [from, to) in the full text. Sections tile the text: the first starts at 0, each ends where the next starts. */
  from: number;
  to: number;
  /**
   * Start of the section body: after the `---` + `[Np]` lines for pages, after `---` for the history (the body
   * then starts with the `## Export history` heading), `from` for the header.
   */
  bodyFrom: number;
}

/** Split an exported review into sections. Text without any boundary is one header section. */
export function fullViewSections(text: string): FullViewSection[] {
  const lines = text.split("\n");
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }
  const at = (i: number) => (i < lines.length ? starts[i] : text.length);
  const inFence = fenceMask(lines);

  const out: FullViewSection[] = [{ kind: "header", page: null, from: 0, to: text.length, bodyFrom: 0 }];
  const open = (s: Omit<FullViewSection, "to">) => {
    out[out.length - 1].to = s.from;
    out.push({ ...s, to: text.length });
  };
  for (let i = 0; i + 1 < lines.length; i++) {
    if (inFence[i] || !isRuleLine(lines[i])) continue;
    const p = matchPageMarker(lines[i + 1]);
    if (p !== null) {
      open({ kind: "page", page: p, from: at(i), bodyFrom: at(i + 2) });
      i++;
      continue;
    }
    if (isHistoryHeading(lines[i + 1])) {
      open({ kind: "history", page: null, from: at(i), bodyFrom: at(i + 1) });
      break; // everything after the history heading belongs to it (parser rule)
    }
  }
  return out;
}

/**
 * Where page `page` is in the full view: the index of its section (`exact`), or, for a page without notes, the
 * section a note for it would appear before (the next page section, else the history, else the last section).
 */
export function locatePage(sections: readonly FullViewSection[], page: number): { index: number; exact: boolean } {
  const exact = sections.findIndex((s) => s.kind === "page" && s.page === page);
  if (exact >= 0) return { index: exact, exact: true };
  const next = sections.findIndex((s) => (s.kind === "page" && (s.page ?? 0) > page) || s.kind === "history");
  return { index: next >= 0 ? next : Math.max(0, sections.length - 1), exact: false };
}

/** Section containing offset `pos` (the last one for pos >= text length). */
export function sectionAt(sections: readonly FullViewSection[], pos: number): number {
  for (let i = sections.length - 1; i >= 0; i--) if (pos >= sections[i].from) return i;
  return 0;
}
