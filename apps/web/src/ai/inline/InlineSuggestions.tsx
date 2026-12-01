// Inline AI suggestions in the notes editor (docs/LLM.md A.6): finished polish / ask / translate results of this window are
// shown where they apply, as virtual edits that are not part of the note until accepted. Formatted mode: the
// CodeMirror editor draws them in the text (NotesEditor.setInlineSuggestions). Markdown mode: a floating box at the
// comment (TextareaSuggestions). Accept = the job's Apply / Add to note (one undoable edit); reject = the
// suggestion goes away (the job stays in the AI panel). Mounted once in the notes pane.
import { useEffect } from "preact/hooks";
import { currentPage, doc, notes } from "../../app/state";
import { t } from "../../app/i18n";
import { editorRevision, getEditor } from "../../notes/controller";
import { dispatchLocal, jobById, jobs } from "../jobs";
import { inlineSuggestionsFor, type InlineHandlers } from "./model";
import { TextareaSuggestions } from "./TextareaSuggestions";

const handlers: InlineHandlers = {
  accept(id) {
    const job = jobById(id);
    if (!job) return;
    const result = (job.data as { result?: string | null }).result ?? "";
    if (job.kind === "polish" || job.kind === "translate") void dispatchLocal(id, { type: "do", name: "apply", args: { text: result } });
    else if (job.kind === "ask") void dispatchLocal(id, { type: "do", name: "insert", args: { text: result } });
  },
  reject(id) {
    void dispatchLocal(id, { type: "do", name: "reject" });
  },
};

export function InlineSuggestions() {
  void editorRevision.value;
  const page = currentPage.value.page;
  const note = notes.value.get(page) ?? "";
  const ed = getEditor();
  const list = inlineSuggestionsFor(jobs.value, page, ed ? ed.getValue() : note, doc.value?.sha256 ?? null, {
    change: t("ai.sum.change", "Change suggestion"),
    answer: t("ai.sum.answer", "Answer"),
    translation: t("ai.tr.translation", "Translation"),
  });
  const inEditor = !!ed?.setInlineSuggestions;

  // Formatted mode: hand the current list to the editor after every render (it skips unchanged lists).
  useEffect(() => {
    if (ed?.setInlineSuggestions) ed.setInlineSuggestions(list, handlers);
  });
  // Clear them when the editor goes away or this component unmounts.
  useEffect(() => () => ed?.setInlineSuggestions?.([], handlers), [ed]);

  if (inEditor || !ed || !list.length) return null;
  return <TextareaSuggestions list={list} handlers={handlers} />;
}
