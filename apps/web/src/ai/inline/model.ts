// Inline AI suggestions (docs/LLM.md A.6): finished AI results shown inside the notes editor as virtual edits —
// never part of the note text until accepted. Formatted mode (CodeMirror) draws them in the text flow
// (editor-cm/inlineSuggestions.ts); Markdown mode (textarea) shows a floating box at the comment
// (ai/inline/TextareaSuggestions.tsx). Pure: unit tested in test/ai-inline.test.ts.
import type { AiJob } from "../jobs";
import { commentAt, relocateRange } from "../tasks";

/** One virtual edit on the shown page. Offsets are in the current note text. */
export interface InlineSuggestion {
  /** Job id. */
  id: string;
  /** replace: [from, to) would become `text` (polish, note translation); insert: `text` would go in at `from` (= to) (an answer, quote translation). */
  kind: "replace" | "insert";
  from: number;
  to: number;
  text: string;
  /** Short localized tag ("Change suggestion", "Answer"). */
  label: string;
}

/** What accepting / rejecting an inline suggestion does (ai/inline/InlineSuggestions.tsx). */
export interface InlineHandlers {
  accept(id: string): void;
  reject(id: string): void;
}

/** Fields of the job data this module reads (kinds/polish.ts PolishData, kinds/ask.tsx AskData, kinds/translate.tsx TranslateData). */
interface PolishLike {
  page: number;
  from: number;
  body: string;
  result: string | null;
  applied: boolean;
  rejected?: boolean;
}
interface TranslateLike {
  page: number;
  what: "note" | "quote";
  cursor: number | null;
  from: number;
  text: string;
  result: string | null;
  applied: boolean;
  rejected?: boolean;
}
interface AskLike {
  page: number;
  cursor: number | null;
  result: string | null;
  inserted: boolean;
  rejected?: boolean;
}

/** Text an answer insertion adds after the comment (same spacing as kinds/ask.tsx insertAnswer). */
export function answerInsertion(note: string, at: number, answer: string): string {
  const before = note.slice(0, at);
  const sep = before.trim() === "" ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const tail = note.slice(at).startsWith("\n") ? "" : "\n";
  return `${sep}${answer}${tail}`;
}

/**
 * The inline suggestions of `page` given this window's jobs and the note as it is now. Polish targets are found
 * again when the user edited around them (relocateRange); a suggestion whose original text is gone is dropped
 * (it stays in the AI panel). Sorted by position.
 */
export function inlineSuggestionsFor(
  jobs: readonly AiJob[],
  page: number,
  note: string,
  docSha: string | null,
  labels: { change: string; answer: string; translation?: string },
): InlineSuggestion[] {
  const out: InlineSuggestion[] = [];
  for (const j of jobs) {
    if (j.status !== "done" || j.docSha !== docSha) continue;
    if (j.kind === "polish") {
      const d = j.data as PolishLike;
      if (d.page !== page || d.result === null || d.applied || d.rejected || !d.result.trim()) continue;
      const at = relocateRange(note, d.from, d.body);
      if (at === null) continue;
      out.push({ id: j.id, kind: "replace", from: at, to: at + d.body.length, text: d.result, label: labels.change });
    } else if (j.kind === "ask") {
      const d = j.data as AskLike;
      if (d.page !== page || !d.result || d.inserted || d.rejected) continue;
      const at = d.cursor === null ? note.length : commentAt(note, Math.min(d.cursor, note.length)).bodyTo;
      out.push({ id: j.id, kind: "insert", from: at, to: at, text: d.result, label: labels.answer });
    } else if (j.kind === "translate") {
      const d = j.data as TranslateLike;
      if (d.page !== page || d.result === null || d.applied || d.rejected || !d.result.trim()) continue;
      const label = labels.translation ?? (d.what === "note" ? labels.change : labels.answer);
      if (d.what === "note") {
        const at = relocateRange(note, d.from, d.text);
        if (at === null) continue;
        out.push({ id: j.id, kind: "replace", from: at, to: at + d.text.length, text: d.result, label });
      } else {
        const at = d.cursor === null ? note.length : commentAt(note, Math.min(d.cursor, note.length)).bodyTo;
        out.push({ id: j.id, kind: "insert", from: at, to: at, text: d.result, label });
      }
    }
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** The suggestion whose range holds the caret (inserts: the caret at its anchor). */
export function suggestionAt(list: readonly InlineSuggestion[], caret: number): InlineSuggestion | null {
  return list.find((s) => caret >= s.from && caret <= s.to) ?? null;
}
