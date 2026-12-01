// AI menu (docs/LLM.md A.4): a top-level menu between Go (40) and Help (90). Without a provider it holds only
// "Set up AI…"; nothing else in the app shows AI buttons or hints. Dialogs are loaded on first use (own chunks).
import { parseNote } from "@pdf-reviewer/core";
import { doc, notes, notesReadOnly } from "../app/state";
import { t } from "../app/i18n";
import { registerCommand, registerMenu, registerMenuItems } from "../menu/registry";
import { getEditor } from "../notes/controller";
import { pdfTextAvailable } from "./docText";
import { aiConfigured } from "./store";
import { openAiSettings } from "./ui";

export const AI_MENU = "ai";

const hasDoc = () => !!doc.value;
const canEdit = () => hasDoc() && !notesReadOnly.value && !!getEditor();

function hasQuotedComment(): boolean {
  for (const note of notes.value.values()) if (note.includes("```") || note.includes("~~~")) if (parseNote(note).comments.length) return true;
  return false;
}

let done = false;
export function registerAiMenu(): void {
  if (done) return;
  done = true;
  registerMenu({ id: AI_MENU, label: () => t("menu.ai", "AI"), order: 60 });
  const configured = () => aiConfigured.value;

  registerCommand({
    id: "ai.setup",
    label: () => t("ai.menu.setup", "Set up AI…"),
    visible: () => !configured(),
    run: openAiSettings,
  });
  registerCommand({
    id: "ai.polish",
    label: () => t("ai.menu.polish", "Polish comment…"),
    visible: configured,
    enabled: canEdit,
    run: () => void import("./PolishDialog").then((m) => m.openPolishDialog()),
  });
  registerCommand({
    id: "ai.ask",
    label: () => t("ai.menu.ask", "Ask about this quote…"),
    visible: configured,
    enabled: () => hasDoc() && !!getEditor(),
    run: () => void import("./AskDialog").then((m) => m.openAskDialog()),
  });
  registerCommand({
    id: "ai.check",
    label: () => t("ai.menu.check", "Check comments against this PDF…"),
    visible: configured,
    enabled: () => hasDoc() && pdfTextAvailable() && hasQuotedComment(),
    run: () => void import("./CheckDialog").then((m) => m.openCheckDialog()),
  });
  registerCommand({
    id: "ai.draft",
    label: () => t("ai.menu.draft", "Suggest review comments…"),
    visible: configured,
    enabled: () => hasDoc() && pdfTextAvailable() && !notesReadOnly.value,
    run: () => void import("./DraftDialog").then((m) => m.openDraftDialog()),
  });
  registerCommand({
    id: "ai.settings",
    label: () => t("ai.menu.settings", "AI settings…"),
    visible: configured,
    run: openAiSettings,
  });
  registerMenuItems(AI_MENU, ["ai.setup"], { group: "setup", order: 1 });
  registerMenuItems(AI_MENU, ["ai.polish", "ai.ask"], { group: "comment", order: 10 });
  registerMenuItems(AI_MENU, ["ai.check", "ai.draft"], { group: "document", order: 20 });
  registerMenuItems(AI_MENU, ["ai.settings"], { group: "settings", order: 90 });
}

registerAiMenu();
