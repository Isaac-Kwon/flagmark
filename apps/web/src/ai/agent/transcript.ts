// The "what was sent" text of an exploring conversation (the job card's preview, docs/LLM.md A.7), shared by both
// adapters: what the app sent, never the model's output; keys redacted.
import { clean } from "../client";
import type { ToolCall, ToolResult } from "./types";

/** The "what was sent" text of a conversation: system, first user message, tool results and notes. Never model output. */
export class SentLog {
  private readonly parts: string[];
  constructor(system: string, user: string) {
    this.parts = [system, user];
  }
  /** Results of one turn's calls (looked up by id for the tool name and arguments) and the note after them. */
  addResults(calls: readonly ToolCall[], results: readonly ToolResult[], note?: string): void {
    const byId = new Map(calls.map((c) => [c.id, c]));
    const lines = results.map((r) => {
      const c = byId.get(r.id);
      const head = c ? `${c.name} ${JSON.stringify(c.input)}` : r.id;
      return `[tool result for ${head}${r.isError ? " (error)" : ""}]\n${r.content}`;
    });
    if (note) lines.push(`[note]\n${note}`);
    if (lines.length) this.parts.push(lines.join("\n\n"));
  }
  text(): string {
    return clean(this.parts.join("\n\n---\n\n"));
  }
}
