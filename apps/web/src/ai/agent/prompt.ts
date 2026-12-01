// Prompt text of document exploration (docs/LLM.md A.7). Pure; English, never t() (prompts are code).
import type { Shown } from "./types";

/**
 * Instructions appended to a task's system prompt when the model may explore the document. The tool descriptions
 * say how each tool works; this says when to use them, how to cite and what to do when the text doesn't settle it.
 */
export function exploreInstructions(numPages: number, maxLines: number): string {
  return [
    "",
    `You can look through the whole document (${numPages} pages) with tools before you answer: search_text, find_label, read_lines and outline.`,
    "- The quote and the text around it are given below. Use the tools when the answer depends on text elsewhere: a symbol, term or abbreviation defined earlier, an equation, figure, table or section the passage refers to, or a claim to compare with another part. Do not use them when the given text settles the question.",
    "- Make a few targeted calls; independent calls can go in the same turn. Reading is limited to about " + maxLines + " lines in total, so read only the lines you need.",
    "- Cite the document for each statement that relies on it, as [p.5 L12] or [p.5 L12-14], with the page and line numbers shown in the given text and in tool results. Cite only lines you have seen.",
    "- If the document does not settle the question, say so and say what you looked for.",
    "- Your final message is the answer itself, for the reviewer; do not describe your searches in it.",
  ].join("\n");
}

/**
 * Lines the model sees before any tool call (the context of the ask prompt): a quote's lines ± `pad`, or the whole
 * page. Citations of these lines count as verified.
 */
export function contextEvidence(page: number, pageLineCount: number, range: { start: number; end: number } | null, pad: number): Shown[] {
  if (pageLineCount <= 0) return [];
  if (!range) return [{ page, from: 1, to: pageLineCount }];
  return [{ page, from: Math.max(1, range.start - pad), to: Math.min(pageLineCount, range.end + pad) }];
}
