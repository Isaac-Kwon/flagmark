// Typing keys shared by the page notes editor and the overall comment editor: Tab indent, formatting shortcuts
// (Mod+B / I / E, Mod+Shift+X / 7 / 8) and list continuation on Enter. They act on the editor being typed in
// (controller.getTypingEditor).
import { continueListInEditor, runFormat } from "./FormatToolbar";
import { isMac } from "./keys";
import { formatForKey } from "./mdFormat";
import { handleTabKey } from "./tabKey";

/** True when the key was handled (default prevented); the caller then stops. */
export function handleTypingKey(e: KeyboardEvent): boolean {
  if (handleTabKey(e)) return true;
  const fmt = formatForKey(e, isMac());
  if (fmt) {
    // Also keeps the browser's own Ctrl+B / Ctrl+I (contenteditable bold) and Ctrl+E (address bar) away.
    e.preventDefault();
    e.stopPropagation();
    void runFormat(fmt);
    return true;
  }
  // Enter on a list item continues the list (empty item: ends it). Shift+Enter and IME Enter stay plain.
  if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
    if (continueListInEditor()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return true;
  }
  return false;
}
