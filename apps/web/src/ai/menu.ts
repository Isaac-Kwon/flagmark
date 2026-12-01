// AI menu (docs/LLM.md A.4): a top-level menu between Go (40) and Help (90). Without a provider it holds only
// "Set up AI…"; nothing else in the app shows AI buttons or hints. Tasks run as jobs (jobs.ts) whose progress and
// results show in the AI panel (panel/); the task modules load on first use (entry.ts).
import "./host";
import { t } from "../app/i18n";
import { registerCommand, registerMenu, registerMenuItems } from "../menu/registry";
import { SHORTCUTS } from "../menu/shortcuts";
import { isPhone } from "../mobile/device";
import { windowRole } from "../session/role";
import { openAiPanelWindow, panelWindowOpen } from "./bridge";
import { can, hasDoc, startAsk, startCheck, startDraft, startPolish, startTranslate } from "./entry";
import { aiPanelShown, toggleAiPanel } from "./panel/panelState";
import { aiConfigured } from "./store";
import { openAiSettings } from "./ui";

export const AI_MENU = "ai";

/** This window has an AI dock (under its notes pane, or under the PDF when the notes are in another window). */
export function notesPaneHere(): boolean {
  if (!hasDoc()) return false;
  // Every pane window has a dock: under the notes, or under the PDF when the notes pane is elsewhere.
  return windowRole.kind !== "viewer" && windowRole.kind !== "ai";
}

/** "Show AI panel" / Alt+I can do something here: show the dock, or bring the panel window to the front. */
export function canToggleAiPanel(): boolean {
  return panelWindowOpen.value || notesPaneHere();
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
    shortcut: SHORTCUTS.aiPolish,
    visible: configured,
    enabled: can.polish,
    run: startPolish,
  });
  registerCommand({
    id: "ai.ask",
    label: () => t("ai.menu.ask", "Ask about this quote…"),
    shortcut: SHORTCUTS.aiAsk,
    visible: configured,
    enabled: can.ask,
    run: () => startAsk(),
  });
  registerCommand({
    id: "ai.translate",
    label: () => t("ai.menu.translate", "Translate…"),
    visible: configured,
    enabled: can.ask,
    run: () => startTranslate(),
  });
  registerCommand({
    id: "ai.check",
    label: () => t("ai.menu.check", "Check comments against this PDF…"),
    visible: configured,
    enabled: can.check,
    run: startCheck,
  });
  registerCommand({
    id: "ai.draft",
    label: () => t("ai.menu.draft", "Suggest review comments…"),
    visible: configured,
    enabled: can.draft,
    run: startDraft,
  });
  registerCommand({
    id: "ai.panel",
    label: () => t("ai.menu.panel", "Show AI panel"),
    shortcut: SHORTCUTS.aiPanel,
    kind: "checkbox",
    checked: aiPanelShown,
    visible: configured,
    // With the panel in its own window, the command brings that window to the front.
    enabled: canToggleAiPanel,
    run: toggleAiPanel,
  });
  registerCommand({
    id: "ai.panelWindow",
    label: () => t("ai.menu.panelWindow", "Open AI panel in a separate window"),
    visible: () => configured() && !isPhone.value,
    run: openAiPanelWindow,
  });
  registerCommand({
    id: "ai.settings",
    label: () => t("ai.menu.settings", "AI settings…"),
    visible: configured,
    run: openAiSettings,
  });
  registerMenuItems(AI_MENU, ["ai.setup"], { group: "setup", order: 1 });
  registerMenuItems(AI_MENU, ["ai.polish", "ai.ask", "ai.translate"], { group: "comment", order: 10 });
  registerMenuItems(AI_MENU, ["ai.check", "ai.draft"], { group: "document", order: 20 });
  registerMenuItems(AI_MENU, ["ai.panel", "ai.panelWindow"], { group: "panel", order: 30 });
  registerMenuItems(AI_MENU, ["ai.settings"], { group: "settings", order: 90 });
}

registerAiMenu();
