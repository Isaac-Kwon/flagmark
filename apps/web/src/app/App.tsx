// Top-level layout (§2.1): the menubar across the top, below it PDF pane (left) | resizer | Notes pane (right).
// Feature agents fill in PdfPane (src/pdf) and NotesPane (src/notes) and OpenScreen (src/notes/lifecycle).
import { useRef, useState } from "preact/hooks";
import { doc, statusMessage } from "./state";
import { PdfPane } from "../pdf/PdfPane";
import { NotesPane } from "../notes/NotesPane";
import { OpenScreen, OpenScreenBar } from "../notes/OpenScreen";
import { Icon } from "./Icon";
import { t } from "./i18n";
import { OfflineBadge } from "../pwa/OfflineBadge";
import { DialogHost } from "../notes/dialog";
import { detachedPane, requestMainPage, windowRole } from "../session";
import { FullView } from "../notes/FullView";
import { DetachedWaiting } from "../session/DetachButton";
import { isPhone, isPortrait, isTablet } from "../mobile/device";
import { MobileSheet } from "../mobile/MobileSheet";
import { MenuBar } from "../menu/MenuBar";
import "../mobile/lineOverlayDefault";

export function App() {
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
  return (
    <div class="app-shell">
      <MenuBar compact={compact} />
      <AppBody />
    </div>
  );
}

function AppBody() {
  // Share of the first pane (PDF) along the split axis: width (side by side) or height (iPad portrait).
  const [leftPct, setLeftPct] = useState(55);
  const rootRef = useRef<HTMLDivElement>(null);
  // iPad in portrait stacks the panes: PDF on top, Notes below (§2.2).
  const stacked = isTablet.value && isPortrait.value;

  const onResizerPointerDown = (e: PointerEvent) => {
    const root = rootRef.current;
    if (!root) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = root.getBoundingClientRect();
      const pct = stacked ? ((ev.clientY - r.top) / r.height) * 100 : ((ev.clientX - r.left) / r.width) * 100;
      setLeftPct(Math.min(85, Math.max(15, pct)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onResizerKey = (e: KeyboardEvent) => {
    const less = stacked ? "ArrowUp" : "ArrowLeft";
    const more = stacked ? "ArrowDown" : "ArrowRight";
    if (e.key === less) setLeftPct((p) => Math.max(15, p - 2));
    if (e.key === more) setLeftPct((p) => Math.min(85, p + 2));
  };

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

  return (
    <div class={stacked ? "app app--stacked" : "app"} ref={rootRef} style={{ "--left": `${leftPct}%` }}>
      <section class={hasDoc ? "pane pane--pdf" : "pane pane--pdf pane--empty"} aria-label="PDF">
        {hasDoc ? <PdfPane /> : <EmptyPdfPane />}
      </section>
      <div
        class="resizer"
        role="separator"
        aria-orientation={stacked ? "horizontal" : "vertical"}
        aria-valuenow={Math.round(leftPct)}
        tabIndex={0}
        onPointerDown={onResizerPointerDown}
        onKeyDown={onResizerKey}
      />
      <section class={hasDoc ? "pane pane--notes" : "pane pane--notes pane--empty"} aria-label="Notes">
        {hasDoc ? <NotesPane /> : <EmptyNotesPane />}
      </section>
      {statusEl}
      <OfflineBadge />
    </div>
  );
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
