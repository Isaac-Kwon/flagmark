// Formatting commands for the notes editor: the toolbar above the editor, the editor shortcuts (NotesPane) and
// the Edit menu all run runFormat(). The edit itself is computed by ./mdFormat.ts (DOM-free) and applied by the
// editor as one undoable change, so plain and formatted mode produce the same text.
import { signal, type Signal } from "@preact/signals";
import { notesReadOnly } from "../app/state";
import { t } from "../app/i18n";
import { IconButton } from "../app/IconButton";
import type { IconName } from "../app/Icon";
import { formatShortcut } from "../menu/registry";
import { SHORTCUTS } from "../menu/shortcuts";
import { getEditor, getOverallEditor, getTypingEditor } from "./controller";
import type { NotesEditor } from "./editor";
import { isMac } from "./keys";
import { activeFormats, applyFormat, continueList, type FormatKind } from "./mdFormat";
import { settings } from "../settings/store";
import { TagChip } from "../settings/TagsSection";
import { openSettings } from "../settings/SettingsDialog";
import { tagList } from "./tagStore";
import { insertTagEdit } from "./tags";

export interface FormatDef {
  kind: FormatKind;
  icon: IconName;
  label: () => string;
  shortcut?: string;
}

export const FORMATS: FormatDef[] = [
  { kind: "bold", icon: "bold", label: () => t("format.bold", "Bold"), shortcut: SHORTCUTS.bold },
  { kind: "italic", icon: "italic", label: () => t("format.italic", "Italic"), shortcut: SHORTCUTS.italic },
  { kind: "strike", icon: "strikethrough", label: () => t("format.strike", "Strikethrough"), shortcut: SHORTCUTS.strike },
  { kind: "code", icon: "code", label: () => t("format.code", "Inline code"), shortcut: SHORTCUTS.code },
  { kind: "heading", icon: "heading", label: () => t("format.heading", "Heading") },
  { kind: "bullet", icon: "list", label: () => t("format.bullet", "Bulleted list"), shortcut: SHORTCUTS.bullet },
  { kind: "numbered", icon: "list-ordered", label: () => t("format.numbered", "Numbered list"), shortcut: SHORTCUTS.numbered },
  { kind: "task", icon: "list-checks", label: () => t("format.task", "Checklist"), shortcut: SHORTCUTS.task },
  { kind: "quote", icon: "quote", label: () => t("format.blockquote", "Block quote"), shortcut: SHORTCUTS.quoteBlock },
];

/** Which editor a toolbar belongs to: the page notes, or the overall comment (notes/OverallPane.tsx). */
export type FormatTarget = "page" | "overall";

/** Formats active at each editor's selection (pressed toolbar buttons). */
const active: Record<FormatTarget, Signal<ReadonlySet<FormatKind>>> = {
  page: signal(new Set()),
  overall: signal(new Set()),
};

const editorOf = (target: FormatTarget): NotesEditor | null => (target === "overall" ? getOverallEditor() : getEditor());

/**
 * Apply `kind` to an editor's selection (commits an IME composition first, §6). Without `ed`: the editor being
 * typed in (shortcuts, Edit menu); a toolbar passes its own editor.
 */
export async function runFormat(kind: FormatKind, ed: NotesEditor | null = getTypingEditor()): Promise<void> {
  if (!ed || notesReadOnly.peek()) return;
  if (ed.isComposing()) await ed.commitComposition();
  const edit = applyFormat(ed.getValue(), ed.getSelection(), kind);
  if (!edit) {
    ed.focus();
    return;
  }
  ed.replaceRange(edit.from, edit.to, edit.insert, edit.selFrom, edit.selTo);
}

/** Insert "[label] " at the notes editor's cursor (toolbar tag button). */
export async function insertTag(label: string, ed: NotesEditor | null = getTypingEditor()): Promise<void> {
  if (!ed || notesReadOnly.peek()) return;
  if (ed.isComposing()) await ed.commitComposition();
  const edit = insertTagEdit(ed.getValue(), ed.getSelection(), label);
  if (!edit) return;
  ed.replaceRange(edit.from, edit.to, edit.insert, edit.selFrom, edit.selTo);
}

/** Enter on a list item: continue (or end) the list. True when handled (the caller swallows the key). */
export function continueListInEditor(): boolean {
  const ed = getTypingEditor();
  if (!ed || notesReadOnly.peek() || ed.isComposing()) return false;
  const edit = continueList(ed.getValue(), ed.getSelection());
  if (!edit) return false;
  ed.replaceRange(edit.from, edit.to, edit.insert, edit.selFrom, edit.selTo);
  return true;
}

/** Keep the toolbar's pressed state in sync with `ed` (one recompute per frame). Returns an unsubscribe function. */
export function trackFormats(ed: NotesEditor, target: FormatTarget = "page"): () => void {
  const state = active[target];
  let frame = 0;
  const update = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = activeFormats(ed.getValue(), ed.getSelection());
      const prev = state.peek();
      if (next.size !== prev.size || [...next].some((k) => !prev.has(k))) state.value = next;
    });
  };
  const off = ed.onSelectionChange(update);
  update();
  return () => {
    off();
    if (frame) cancelAnimationFrame(frame);
    state.value = new Set();
  };
}

/** Review tags (Settings ▸ Tags): one button per tag inserts it; the last button edits the list. */
function TagButtons(props: { readOnly: boolean; target: FormatTarget }) {
  const mac = isMac();
  const tags = tagList.value.filter((x) => x.label.trim());
  return (
    <>
      <span class="notes-fmt__sep" aria-hidden="true" />
      <span class="notes-fmt__tags" role="group" aria-label={t("tags.insertGroup", "Insert tag")} data-testid="notes-format-tags">
        {tags.map((tag, i) => {
          const label = tag.label.trim();
          const insert = t("tags.insert", "Insert [{tag}]", { tag: label });
          const keys = i < 9 ? `${formatShortcut(`Mod+${i + 1}`, mac)}, ${formatShortcut(`Alt+${i + 1}`, mac)}` : "";
          return (
            <button
              type="button"
              class="btn btn--ghost btn--sm notes-fmt__tag"
              title={keys ? `${insert} (${keys})` : insert}
              data-tag={label}
              disabled={props.readOnly}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void insertTag(label, editorOf(props.target))}
            >
              <TagChip tag={tag} />
            </button>
          );
        })}
        <IconButton
          icon="palette"
          size="sm"
          label={t("tags.edit", "Edit tags…")}
          data-testid="notes-format-tags-edit"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void openSettings({ section: "tags" })}
        />
      </span>
    </>
  );
}

export function FormatToolbar(props: { target?: FormatTarget }) {
  const target = props.target ?? "page";
  const mac = isMac();
  const readOnly = notesReadOnly.value;
  const on = active[target].value;
  return (
    <div
      class="notes-fmt"
      role="toolbar"
      aria-label={target === "overall" ? t("overall.formatToolbar", "Formatting (overall comment)") : t("format.toolbar", "Formatting")}
      data-testid={target === "overall" ? "notes-overall-format-toolbar" : "notes-format-toolbar"}
    >
      {FORMATS.map((f, i) => (
        <>
          {(i === 4 || i === 5) && <span class="notes-fmt__sep" aria-hidden="true" />}
          <IconButton
            icon={f.icon}
            size="sm"
            class="btn--toggle"
            label={f.label()}
            title={f.shortcut ? `${f.label()} (${formatShortcut(f.shortcut, mac)})` : f.label()}
            aria-pressed={on.has(f.kind)}
            data-format={f.kind}
            disabled={readOnly}
            // Keep the focus (and the selection) in the editor while clicking.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void runFormat(f.kind, editorOf(target))}
          />
        </>
      ))}
      {settings.value.tagsInToolbar && <TagButtons readOnly={readOnly} target={target} />}
    </div>
  );
}
