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
import { can, hasDoc, startAsk, startCheck, startDraft, startPolish, startTranslate, startTranslateTo, translateToLabel } from "./entry";
import { aiPanelShown, dockPlace, setPanelPlace, sideAllowed, toggleAiPanel, windowAllowed } from "./panel/panelState";
import { aiConfigured, translateTargets } from "./store";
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
  // One-click targets set in AI settings (up to two), then the window for any other language.
  for (const i of [0, 1]) {
    registerCommand({
      id: `ai.translateTo${i + 1}`,
      label: () => translateToLabel(translateTargets.value[i] ?? ""),
      visible: () => configured() && !!translateTargets.value[i],
      enabled: can.ask,
      run: () => {
        const code = translateTargets.peek()[i];
        if (code) startTranslateTo(code);
      },
    });
  }
  registerCommand({
    id: "ai.translate",
    label: () => (translateTargets.value.length ? t("ai.menu.translateOther", "Translate (other)…") : t("ai.menu.translate", "Translate…")),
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
  // Where the panel sits in pane windows (docs/LLM.md A.6). Phones always use the dock, so no choice is offered
  // there; the iPad portrait layout has no right sidebar.
  registerCommand({
    id: "ai.panelPlace.bottom",
    label: () => t("ai.menu.placeBottom", "AI panel at the bottom"),
    kind: "radio",
    checked: () => dockPlace.value === "bottom",
    visible: () => configured() && windowAllowed.value,
    run: () => setPanelPlace("bottom"),
  });
  registerCommand({
    id: "ai.panelPlace.side",
    label: () => t("ai.menu.placeSide", "AI panel on the right"),
    kind: "radio",
    checked: () => dockPlace.value === "side",
    visible: () => configured() && sideAllowed.value,
    run: () => setPanelPlace("side"),
  });
  registerCommand({
    id: "ai.panelPlace.window",
    label: () => t("ai.menu.placeWindow", "AI panel in a separate window only"),
    kind: "radio",
    checked: () => dockPlace.value === "window",
    visible: () => configured() && windowAllowed.value,
    run: () => setPanelPlace("window"),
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
  registerMenuItems(AI_MENU, ["ai.polish", "ai.ask", "ai.translateTo1", "ai.translateTo2", "ai.translate"], { group: "comment", order: 10 });
  registerMenuItems(AI_MENU, ["ai.check", "ai.draft"], { group: "document", order: 20 });
  registerMenuItems(AI_MENU, ["ai.panel", "ai.panelPlace.bottom", "ai.panelPlace.side", "ai.panelPlace.window", "ai.panelWindow"], { group: "panel", order: 30 });
  registerMenuItems(AI_MENU, ["ai.settings"], { group: "settings", order: 90 });
}

registerAiMenu();
