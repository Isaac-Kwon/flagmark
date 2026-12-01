// PDF pane commands in the menubar (§2.1): Edit (quote, area quote, find), View (line numbers, outline, zoom),
// Go (go to page). The mounted PDF pane publishes its controls in `pdfMenuApi`; without a PDF pane in this
// window (empty state, detached Notes window) the items are disabled.
import { signal } from "@preact/signals";
import { actions } from "../app/actions";
import { doc } from "../app/state";
import { t } from "../app/i18n";
import { MENU, registerCommand, registerMenuItems } from "../menu/registry";
import { SHORTCUTS } from "../menu/shortcuts";
import { isPhone } from "../mobile/device";
import { PDF_SPREAD_MODES, type PdfSpreadMode } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";
import { lineOverlayEnabled, type PdfViewerController } from "./viewer";

export interface PdfMenuApi {
  ctrl: PdfViewerController;
  outlineOpen: boolean;
  setOutlineOpen(open: boolean): void;
  areaMode: boolean;
  setAreaMode(on: boolean): void;
  /** True when a text-layer selection can be quoted now. */
  canQuote(): boolean;
  quote(): void;
}

export function pdfSpreadLabel(mode: PdfSpreadMode): string {
  switch (mode) {
    case "odd":
      return t("pdf.spread.odd", "Two pages");
    case "even":
      return t("pdf.spread.even", "Two pages (cover separate)");
    default:
      return t("pdf.spread.none", "Single page");
  }
}

/** Controls of the PDF pane mounted in this window (null when there is none). */
export const pdfMenuApi = signal<PdfMenuApi | null>(null);

const api = () => (doc.value ? pdfMenuApi.value : null);
const ready = () => api()?.ctrl.ready.value ?? false;

let done = false;
export function registerPdfMenu(): void {
  if (done) return;
  done = true;

  // ---- Edit ----------------------------------------------------------------------------------------
  registerCommand({
    id: "edit.quote",
    label: () => t("menu.quote", "Quote selection"),
    shortcut: SHORTCUTS.quote,
    enabled: () => !!api()?.canQuote(),
    run: () => api()?.quote(),
  });
  registerCommand({
    id: "edit.areaQuote",
    label: () => t("menu.areaQuote", "Area quote"),
    shortcut: SHORTCUTS.area,
    // Area selection is not offered on phones (§2.3).
    visible: () => !isPhone.value,
    enabled: ready,
    checked: () => !!api()?.areaMode,
    run: () => {
      const a = api();
      a?.setAreaMode(!a.areaMode);
    },
  });
  registerCommand({ id: "edit.find", label: () => t("pdf.find", "Find in PDF"), enabled: () => !!api(), run: () => actions.focusFind() });
  registerMenuItems(MENU.edit, ["edit.quote", "edit.areaQuote"], { group: "quote", order: 20 });
  registerMenuItems(MENU.edit, ["edit.find"], { group: "find", order: 30 });

  // ---- View ----------------------------------------------------------------------------------------
  registerCommand({
    id: "view.lineNumbers",
    label: () => t("pdf.lineNumbers", "Line numbers"),
    checked: () => lineOverlayEnabled.value,
    run: () => (lineOverlayEnabled.value = !lineOverlayEnabled.peek()),
  });
  registerCommand({
    id: "view.outline",
    label: () => t("pdf.outline", "Outline"),
    enabled: () => !!api(),
    checked: () => !!api()?.outlineOpen,
    run: () => {
      const a = api();
      a?.setOutlineOpen(!a.outlineOpen);
    },
  });
  registerCommand({ id: "view.zoomIn", label: () => t("pdf.zoom.in", "Zoom in"), enabled: ready, run: () => api()?.ctrl.zoomIn() });
  registerCommand({ id: "view.zoomOut", label: () => t("pdf.zoom.out", "Zoom out"), enabled: ready, run: () => api()?.ctrl.zoomOut() });
  registerCommand({
    id: "view.fitWidth",
    label: () => t("pdf.zoom.pageWidth", "Fit width"),
    enabled: ready,
    kind: "radio",
    checked: () => api()?.ctrl.scalePreset.value === "page-width",
    run: () => api()?.ctrl.setScaleValue("page-width"),
  });
  registerMenuItems(MENU.view, ["view.lineNumbers", "view.outline"], { group: "pdf", order: 20 });

  // Page layout: continuous or page-at-a-time scrolling; single page, two pages, two pages with a separate cover.
  registerCommand({
    id: "view.scrollContinuous",
    label: () => t("pdf.scrollContinuous", "Continuous scroll"),
    checked: () => settings.value.pdfScroll === "continuous",
    run: () => updateSettings({ pdfScroll: settings.peek().pdfScroll === "continuous" ? "page" : "continuous" }),
  });
  for (const mode of PDF_SPREAD_MODES) {
    registerCommand({
      id: `view.spread.${mode}`,
      label: () => pdfSpreadLabel(mode),
      kind: "radio",
      // Two-page views are not offered on the iPhone layout (§2.3): it is always a single page.
      visible: () => !isPhone.value,
      checked: () => settings.value.pdfSpread === mode,
      run: () => updateSettings({ pdfSpread: mode }),
    });
  }
  registerMenuItems(MENU.view, ["view.scrollContinuous", ...PDF_SPREAD_MODES.map((m) => `view.spread.${m}`)], { group: "layout", order: 25 });
  registerMenuItems(MENU.view, ["view.zoomIn", "view.zoomOut", "view.fitWidth"], { group: "zoom", order: 30 });

  // ---- Go ------------------------------------------------------------------------------------------
  registerCommand({
    id: "go.page",
    label: () => t("menu.gotoPage", "Go to page…"),
    shortcut: SHORTCUTS.gotoPage,
    enabled: () => !!api(),
    run: () => actions.promptGotoPage(),
  });
  registerMenuItems(MENU.go, ["go.page"], { group: "goto", order: 30 });
}

registerPdfMenu();
