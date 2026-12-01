// A1 as a background job (docs/LLM.md A.4): the rough comment under the cursor (or the selection), its quote and the
// page text around it go to the provider; the rewrite appears in the AI panel and replaces only the comment text
// when the user applies it (one undoable edit). Quote blocks are never touched.
import { currentPage, showStatus } from "../../app/state";
import { t } from "../../app/i18n";
import { getEditor, goToPage } from "../../notes/controller";
import { chat } from "../client";
import { contextAround, replaceInNote } from "../docText";
import { enqueue, registerJobKind, type JobKindDef } from "../jobs";
import { cleanPlainAnswer, commentAt, polishPrompt, quoteBlockAt, relocateRange } from "../tasks";
import { chooseProvider } from "../ui";

export interface PolishData {
  page: number;
  from: number;
  to: number;
  /** The text the AI works on (replaceInNote checks the note still holds it). */
  body: string;
  quote: string | null;
  lines: { start: number; end: number } | null;
  /** Cleaned suggestion once the run is done. */
  result: string | null;
  applied: boolean;
  /** Rejected in the editor or put away from the result strip (the job stays in the panel). */
  rejected?: boolean;
}

/** What Polish works on: the editor selection when there is one, else the comment under the cursor. */
function captureTarget(): Omit<PolishData, "result" | "applied"> | null {
  const ed = getEditor();
  if (!ed) return null;
  const page = currentPage.peek().page;
  const note = ed.getValue();
  const sel = ed.getSelection();
  const c = commentAt(note, sel.from);
  // A selection inside a quote block never becomes the polish target: quote blocks are not rewritten.
  if (sel.to > sel.from && note.slice(sel.from, sel.to).trim() && !quoteBlockAt(note, sel.from, sel.to)) {
    return { page, from: sel.from, to: sel.to, body: note.slice(sel.from, sel.to), quote: c.quote, lines: c.lines };
  }
  return { page, from: c.bodyFrom, to: c.bodyTo, body: c.body, quote: c.quote, lines: c.lines };
}

async function promptFor(d: PolishData) {
  const context = await contextAround(d.page, d.lines, 8);
  return polishPrompt({ quote: d.quote, body: d.body, context });
}

export function excerpt(s: string, n = 48): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

const def: JobKindDef<PolishData> = {
  kind: "polish",
  async run(ctl) {
    const d = ctl.data();
    const prompt = await promptFor(d);
    ctl.setSent(`${prompt.system}\n\n---\n\n${prompt.user}`);
    const r = await chat({
      provider: ctl.provider,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      effort: "low",
      signal: ctl.signal,
      onText: (text) => ctl.setText(cleanPlainAnswer(text)),
      onThinking: ctl.setThinking,
    });
    ctl.addUsage(r.usage ? { model: r.model, ...r.usage } : null);
    const out = cleanPlainAnswer(r.text);
    ctl.setText(out);
    ctl.patchData((x) => ({ ...x, result: out }));
  },
  reset: (d) => ({ ...d, result: null, applied: false, rejected: false }),
  async act(ctx, name, args) {
    if (name === "reveal") {
      // The original comment: its page, the caret at the start of the text the suggestion replaces.
      const d = ctx.job.data;
      await goToPage(d.page);
      const ed = getEditor();
      if (!ed) return;
      const at = relocateRange(ed.getValue(), d.from, d.body);
      ed.focusAt(at ?? Math.min(d.from, ed.getValue().length));
      return;
    }
    if (name === "reject") {
      ctx.patchData((x) => ({ ...x, rejected: true }));
      ctx.markSeen();
      return;
    }
    if (name !== "apply") return;
    const d = ctx.job.data;
    const text = String((args as { text?: string } | undefined)?.text ?? d.result ?? "");
    if (!text.trim()) return;
    if (!replaceInNote(d.page, d.from, d.to, d.body, text)) {
      ctx.setNote({ kind: "error", text: t("ai.polish.changed", "The note changed while the AI was working; nothing was replaced.") });
      return;
    }
    ctx.patchData((x) => ({ ...x, applied: true }));
    ctx.markSeen();
    ctx.setNote({ kind: "info", text: t("ai.polish.done", "Comment replaced.") });
  },
};
registerJobKind(def);

export async function startPolish(): Promise<void> {
  const target = captureTarget();
  if (!target) return;
  if (!target.body.trim()) {
    showStatus(t("ai.polish.empty", "Write a comment first, then polish it."));
    return;
  }
  const title = t("ai.polish.title", "Polish comment");
  const provider = await chooseProvider("polish", title);
  if (!provider) return;
  const data: PolishData = { ...target, result: null, applied: false };
  const prompt = await promptFor(data);
  enqueue<PolishData>({
    kind: "polish",
    title,
    subtitle: `p. ${data.page} · “${excerpt(data.body)}”`,
    page: data.page,
    provider,
    data,
    sent: `${prompt.system}\n\n---\n\n${prompt.user}`,
  });
}
