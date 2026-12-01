// Top-level layout: PDF pane (left) | resizer | Notes pane (right) (§2.1).
// Feature agents fill in PdfPane (src/pdf) and NotesPane (src/notes) and OpenScreen (src/notes/lifecycle).
import { useRef, useState } from "preact/hooks";
import { doc, statusMessage } from "./state";
import { PdfPane } from "../pdf/PdfPane";
import { NotesPane } from "../notes/NotesPane";
import { OpenScreen } from "../notes/OpenScreen";
import { OfflineBadge } from "../pwa/OfflineBadge";
import { DialogHost } from "../notes/dialog";
import { detachedPane, windowRole } from "../session";
import { DetachedWaiting } from "../session/DetachButton";

export function App() {
  const [leftPct, setLeftPct] = useState(55);
  const rootRef = useRef<HTMLDivElement>(null);

  const onResizerPointerDown = (e: PointerEvent) => {
    const root = rootRef.current;
    if (!root) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = root.getBoundingClientRect();
      setLeftPct(Math.min(85, Math.max(15, ((ev.clientX - r.left) / r.width) * 100)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onResizerKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") setLeftPct((p) => Math.max(15, p - 2));
    if (e.key === "ArrowRight") setLeftPct((p) => Math.min(85, p + 2));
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
        {/* NotesPane hosts the dialogs; without it they are rendered here. */}
        {single === "pdf" && <DialogHost />}
        {statusEl}
        <OfflineBadge />
      </div>
    );
  }

  // No document yet: keep the same split layout with empty panes (Overleaf-style shell);
  // the panes fill in once a PDF is opened. The PDF side hosts the open/drop prompt.
  const hasDoc = !!doc.value;
  return (
    <div class="app" ref={rootRef} style={{ "--left": `${leftPct}%` }}>
      <section class={hasDoc ? "pane pane--pdf" : "pane pane--pdf pane--empty"} aria-label="PDF">
        {hasDoc ? <PdfPane /> : <EmptyPdfPane />}
      </section>
      <div
        class="resizer"
        role="separator"
        aria-orientation="vertical"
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

/** PDF side before a document is open: empty toolbar strip + the open/drop prompt. */
function EmptyPdfPane() {
  return (
    <>
      <div class="pane-bar" aria-hidden="true" />
      <div class="pane-body pane-body--center">
        <OpenScreen />
      </div>
    </>
  );
}

/** Notes side before a document is open: empty header strip and an empty page area. */
function EmptyNotesPane() {
  return (
    <>
      <div class="pane-bar" aria-hidden="true" />
      <div class="pane-body pane-body--notes-empty" aria-hidden="true" />
    </>
  );
}
