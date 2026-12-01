// Top-level layout: PDF pane (left) | resizer | Notes pane (right) (§2.1).
// Feature agents fill in PdfPane (src/pdf) and NotesPane (src/notes) and OpenScreen (src/notes/lifecycle).
import { useRef, useState } from "preact/hooks";
import { doc, statusMessage } from "./state";
import { PdfPane } from "../pdf/PdfPane";
import { NotesPane } from "../notes/NotesPane";
import { OpenScreen } from "../notes/OpenScreen";
import { OfflineBadge } from "../pwa/OfflineBadge";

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

  if (!doc.value) {
    return (
      <div class="app app--empty">
        <OpenScreen />
        {status && <div class={`status status--${status.kind}`} role="status">{status.text}</div>}
        <OfflineBadge />
      </div>
    );
  }

  return (
    <div class="app" ref={rootRef} style={{ "--left": `${leftPct}%` }}>
      <section class="pane pane--pdf" aria-label="PDF">
        <PdfPane />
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
      <section class="pane pane--notes" aria-label="Notes">
        <NotesPane />
      </section>
      {status && <div class={`status status--${status.kind}`} role="status">{status.text}</div>}
        <OfflineBadge />
    </div>
  );
}
