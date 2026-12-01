// Top-level layout (§2.1): the menubar across the top, below it PDF pane (left) | resizer | Notes pane (right),
// or optionally three panes: PDF | page notes | full view; optionally the AI sidebar right of all panes.
// Feature agents fill in PdfPane (src/pdf) and NotesPane (src/notes) and OpenScreen (src/notes/lifecycle).
import type { ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { doc, statusMessage } from "./state";
import { PdfPane } from "../pdf/PdfPane";
import { NotesPane } from "../notes/NotesPane";
import { OpenScreen, OpenScreenBar } from "../notes/OpenScreen";
import { Icon } from "./Icon";
import { t } from "./i18n";
import { OfflineBadge } from "../pwa/OfflineBadge";
import { DialogHost } from "../notes/dialog";
import { detachedPane, requestMainPage, windowRole } from "../session";
import { FullView, threePaneShown } from "../notes/FullView";
import { goToPage } from "../notes/controller";
import { DetachedWaiting } from "../session/DetachButton";
import { isPhone, isPortrait, isTablet } from "../mobile/device";
import { MobileSheet } from "../mobile/MobileSheet";
import { MenuBar } from "../menu/MenuBar";
import { AiDock } from "../ai/panel/AiDock";
import { AiSidebar, aiSidebarShown } from "../ai/panel/AiSidebar";
import "../mobile/lineOverlayDefault";

export function App() {
  // The AI panel window (?view=ai, ai/bridge.ts): only the AI job list of every window, no menubar.
  if (windowRole.kind === "ai") {
    return (
      <div class="app-shell">
        <AiPanelWindowRoot />
      </div>
    );
  }
  // The full-view window (?view=full): only the read-only full view, no menubar (its commands are in its bar).
  if (windowRole.kind === "viewer") {
    return (
      <div class="app-shell">
        <FullViewWindowBody />
      </div>
    );
  }
  // One-pane windows (detached pane, or the main window while the other pane is detached) get a compact bar.
  const compact = windowRole.kind === "detached" || detachedPane.value !== null;
  // AI panel placed at the right (docs/LLM.md A.6): a sidebar beside the panes of every pane window with a document.
  // The row is always there so switching the placement never remounts the panes.
  const aside = !!doc.value && aiSidebarShown();
  return (
    <div class="app-shell">
      <MenuBar compact={compact} />
      <div class={aside ? "app-row has-aside" : "app-row"}>
        <AppBody />
        {aside && <AiSidebar />}
      </div>
    </div>
  );
}

/** Where a resizer drag / arrow key puts its divider: percent of the root along the split axis. */
type Divider = "pdf" | "notes";

function AppBody() {
  // Share of the first pane (PDF) along the split axis: width (side by side) or height (iPad portrait).
  const [leftPct, setLeftPct] = useState(55);
  // Three panes (PDF | page notes | full view): the two dividers as percent of the width, kept apart from the
  // two-pane share so switching back restores the earlier split.
  const [three, setThree] = useState({ a: 46, b: 73 });
  const rootRef = useRef<HTMLDivElement>(null);
  // iPad in portrait stacks the panes: PDF on top, Notes below (§2.2).
  const stacked = isTablet.value && isPortrait.value;
  const threePane = threePaneShown();

  /** Move a divider to `pct`, keeping every pane at least ~12% (two panes: 15–85%). */
  const moveDivider = (which: Divider, pct: number) => {
    if (!threePane) return setLeftPct(Math.min(85, Math.max(15, pct)));
    setThree((t3) => (which === "pdf" ? { ...t3, a: Math.min(t3.b - 12, Math.max(15, pct)) } : { ...t3, b: Math.min(88, Math.max(t3.a + 12, pct)) }));
  };
  const dividerPct = (which: Divider) => (!threePane ? leftPct : which === "pdf" ? three.a : three.b);

  const onResizerPointerDown = (which: Divider) => (e: PointerEvent) => {
    const root = rootRef.current;
    if (!root) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = root.getBoundingClientRect();
      moveDivider(which, stacked ? ((ev.clientY - r.top) / r.height) * 100 : ((ev.clientX - r.left) / r.width) * 100);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onResizerKey = (which: Divider) => (e: KeyboardEvent) => {
    const less = stacked ? "ArrowUp" : "ArrowLeft";
    const more = stacked ? "ArrowDown" : "ArrowRight";
    if (e.key === less) moveDivider(which, dividerPct(which) - 2);
    if (e.key === more) moveDivider(which, dividerPct(which) + 2);
  };

  const resizer = (which: Divider, label?: string) => (
    <div
      class="resizer"
      role="separator"
      aria-orientation={stacked ? "horizontal" : "vertical"}
      aria-valuenow={Math.round(dividerPct(which))}
      aria-label={label}
      data-divider={which}
      tabIndex={0}
      onPointerDown={onResizerPointerDown(which)}
      onKeyDown={onResizerKey(which)}
    />
  );

  const status = statusMessage.value;
  const statusEl = status && <div class={`status status--${status.kind}`} role="status">{status.text}</div>;

  // One pane only (§5): a detached pane window, or the main window while the other pane is detached.
  const single = windowRole.kind === "detached" ? windowRole.pane : detachedPane.value === "notes" ? "pdf" : detachedPane.value === "pdf" ? "notes" : null;
  if (windowRole.kind === "detached" && !doc.value) {
    return (
      <div class="app app--empty">
        <DetachedWaiting />
        {statusEl}
      </div>
    );
  }
  if (single && doc.value) {
    return (
      <div class="app app--single">
        {single === "pdf" ? (
          <section class="pane pane--pdf" aria-label="PDF">
            <PdfPane />
            {/* No notes pane in this window: the AI dock sits under the PDF (AI tasks started here show up). */}
            <AiDock />
          </section>
        ) : (
          <section class="pane pane--notes" aria-label="Notes">
            <NotesPane />
          </section>
        )}
        {/* NotesPane hosts the dialogs and (inline, in its footer) the offline badge; without it they are here. */}
        {single === "pdf" && <DialogHost />}
        {statusEl}
        {single === "pdf" && <OfflineBadge />}
      </div>
    );
  }

  // No document yet: keep the same split layout with empty panes (tool-style shell);
  // the panes fill in once a PDF is opened. The PDF side hosts the open/drop prompt.
  const hasDoc = !!doc.value;

  // iPhone (§2.2): full-screen PDF + bottom Notes sheet. No pane detach.
  if (isPhone.value) {
    return (
      <div class="app app--phone">
        <section class="pane pane--pdf" aria-label="PDF">
          {hasDoc ? <PdfPane /> : <EmptyPdfPane />}
        </section>
        {hasDoc && (
          <MobileSheet>
            <NotesPane />
          </MobileSheet>
        )}
        {statusEl}
        <OfflineBadge />
      </div>
    );
  }

  // Three panes (View ▸ Full view beside notes, or the Notes toolbar toggle): PDF | page notes | full view.
  if (threePane) {
    return (
      <div class="app app--three" ref={rootRef} style={{ "--left": `${three.a}%`, "--mid": `${three.b - three.a}%` }}>
        <section class="pane pane--pdf" aria-label="PDF">
          <PdfPane />
        </section>
        {resizer("pdf")}
        <section class="pane pane--notes" aria-label="Notes">
          <NotesPane />
        </section>
        {resizer("notes")}
        <section class="pane pane--full" aria-label={t("full.title", "Full view")}>
          <FullView variant="split" onGoTo={(p) => void goToPage(p)} />
        </section>
        {statusEl}
        <OfflineBadge />
      </div>
    );
  }

  return (
    <div class={stacked ? "app app--stacked" : "app"} ref={rootRef} style={{ "--left": `${leftPct}%` }}>
      <section class={hasDoc ? "pane pane--pdf" : "pane pane--pdf pane--empty"} aria-label="PDF">
        {hasDoc ? <PdfPane /> : <EmptyPdfPane />}
      </section>
      {resizer("pdf")}
      <section class={hasDoc ? "pane pane--notes" : "pane pane--notes pane--empty"} aria-label="Notes">
        {hasDoc ? <NotesPane /> : <EmptyNotesPane />}
      </section>
      {statusEl}
      <OfflineBadge />
    </div>
  );
}

/** AI panel window: loaded as its own chunk (it pulls in every AI job kind's view). */
function AiPanelWindowRoot() {
  const [Body, setBody] = useState<ComponentType | null>(null);
  useEffect(() => {
    void import("../ai/panel/AiPanelWindow").then((m) => setBody(() => m.AiPanelWindow));
  }, []);
  return Body ? <Body /> : null;
}

/** Full-view window: waits for the main window's snapshot, then shows the full view ("Go to page" -> main). */
function FullViewWindowBody() {
  const status = statusMessage.value;
  const statusEl = status && <div class={`status status--${status.kind}`} role="status">{status.text}</div>;
  if (!doc.value) {
    return (
      <div class="app app--empty">
        <DetachedWaiting />
        {statusEl}
      </div>
    );
  }
  return (
    <div class="fvw">
      <FullView variant="window" onGoTo={requestMainPage} />
      <DialogHost />
      {statusEl}
    </div>
  );
}

/** PDF side before a document is open: app bar (brand + app actions) + the open/drop prompt on the canvas. */
function EmptyPdfPane() {
  return (
    <>
      <div class="pane-bar tb">
        <OpenScreenBar />
      </div>
      <div class="pane-body pane-body--center">
        <OpenScreen />
      </div>
    </>
  );
}

/** Notes side before a document is open: header strip and a quiet hint where the page notes will be. */
function EmptyNotesPane() {
  return (
    <>
      <div class="pane-bar tb" aria-hidden="true">
        <span class="pane-bar-label">
          <Icon name="note" />
          {t("detach.paneNotes", "Notes")}
        </span>
      </div>
      <div class="pane-body pane-body--notes-empty" aria-hidden="true">
        <p class="notes-empty-hint">
          <Icon name="note" />
          {t("notes.emptyHint", "Open a PDF to write notes for each page here.")}
        </p>
      </div>
    </>
  );
}
