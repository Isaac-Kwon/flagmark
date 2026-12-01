// Review file format: parse / export (§4.1, §4.2). OWNER: core-format agent.
import type { ExportInput, ExportResult, HistoryEntry, ParsedReview } from "./types";

export function parseReview(_text: string): ParsedReview {
  throw new Error("not implemented");
}

export function exportReview(_input: ExportInput): ExportResult {
  throw new Error("not implemented");
}

/** Format a Date as ISO 8601 minute precision with offset (e.g. 2026-12-01T14:03+09:00). */
export function formatLocalIsoMinute(_d: Date, _tzOffsetMinutes: number): string {
  throw new Error("not implemented");
}

/** Append (or update-in-place per §4.2 dedupe rule) the history entry for this export. */
export function appendHistory(
  _history: HistoryEntry[],
  _entry: { name: string | null; hash8: string; now: Date; tzOffsetMinutes: number },
): HistoryEntry[] {
  throw new Error("not implemented");
}
