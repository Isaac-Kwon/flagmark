// Tab / Shift+Tab in the notes editor: indent / outdent (setting `tabIndent`), see ./indent.ts.
import { notesReadOnly } from "../app/state";
import { settings } from "../settings/store";
import { getTypingEditor } from "./controller";
import { indentEdit } from "./indent";

/** The previous key in the editor was Escape: the next Tab moves focus (keyboard-accessibility escape hatch). */
let afterEscape = false;

async function applyIndent(outdent: boolean, size: 2 | 4): Promise<void> {
  const ed = getTypingEditor();
  if (!ed || notesReadOnly.peek()) return;
  if (ed.isComposing()) await ed.commitComposition();
  const edit = indentEdit(ed.getValue(), ed.getSelection(), size, outdent);
  if (!edit) return;
  ed.replaceRange(edit.from, edit.to, edit.insert, edit.selFrom, edit.selTo);
}

/** True when the key was handled (the caller stops). Call first in the editor's keydown handler. */
export function handleTabKey(e: KeyboardEvent): boolean {
  const wasEscape = afterEscape;
  afterEscape = e.key === "Escape";
  if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.isComposing || e.keyCode === 229) return false;
  const size = settings.peek().tabIndent;
  if (!size || wasEscape || notesReadOnly.peek()) return false;
  e.preventDefault();
  e.stopPropagation();
  void applyIndent(e.shiftKey, size);
  return true;
}
