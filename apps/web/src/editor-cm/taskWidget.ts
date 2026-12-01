// Checkbox widget for task list items ("- [ ] " / "- [x] ") in the formatted editor and the formatted full view.
// DOM APIs only (§7.2). In the editor a click flips the box character in the document ([ ] <-> [x]) as one
// undoable edit; the full view is read-only, so its checkboxes are disabled. Keyboard: Mod+Enter (mdFormat "check").
import { isolateHistory } from "@codemirror/commands";
import { EditorView, WidgetType } from "@codemirror/view";
import { t } from "../app/i18n";

export class TaskWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly interactive: boolean,
  ) {
    super();
  }

  eq(other: TaskWidget): boolean {
    return other.checked === this.checked && other.interactive === this.interactive;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-task";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.tabIndex = -1;
    box.setAttribute("aria-label", t("format.taskDone", "Done"));
    if (!this.interactive) box.disabled = true;
    else {
      // Keep the caret (and the focus) where it is: the click edits the document directly.
      box.addEventListener("mousedown", (e) => e.preventDefault());
      box.addEventListener("click", (e) => {
        e.preventDefault();
        toggleAt(view, wrap);
      });
    }
    wrap.appendChild(box);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** Flip the box of the task item whose widget is `dom` (position looked up now: the text may have moved). */
function toggleAt(view: EditorView, dom: HTMLElement): void {
  if (view.state.readOnly) return;
  const pos = view.posAtDOM(dom);
  const line = view.state.doc.lineAt(pos);
  const idx = line.text.indexOf("[", pos - line.from);
  if (idx < 0) return;
  const at = line.from + idx + 1;
  const cur = view.state.doc.sliceString(at, at + 1);
  if (cur !== " " && cur !== "x" && cur !== "X") return;
  view.dispatch({
    changes: { from: at, to: at + 1, insert: cur === " " ? "x" : " " },
    annotations: isolateHistory.of("full"),
    userEvent: "input.toggle",
  });
}
