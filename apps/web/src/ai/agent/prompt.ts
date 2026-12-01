// Evidence helper of document exploration (docs/LLM.md A.7). The instruction text itself lives in harnessConfig.ts
// (the reviewer can change it, A.8). Pure.
import type { Shown } from "./types";

/**
 * Lines the model sees before any tool call (the context of the ask prompt): a quote's lines ± `pad`, or the whole
 * page. Citations of these lines count as verified.
 */
export function contextEvidence(page: number, pageLineCount: number, range: { start: number; end: number } | null, pad: number): Shown[] {
  if (pageLineCount <= 0) return [];
  if (!range) return [{ page, from: 1, to: pageLineCount }];
  return [{ page, from: Math.max(1, range.start - pad), to: Math.min(pageLineCount, range.end + pad) }];
}
