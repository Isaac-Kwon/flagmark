// AI dock (docs/LLM.md A.6): the AI panel at the bottom of the notes pane, between the editor and the notes
// footer. Collapsed it is one thin status bar ("AI · 1 running · 2 queued"); expanded it shows this window's jobs
// in a resizable area (drag the top edge, or arrow keys on it). Open state and height: panelState.ts.
// Hidden when AI is not set up and there are no jobs; while the panel has its own window, only a one-line
// notice remains. With the panel placed at the right (AiSidebar.tsx) only the result strip is left here, while
// the sidebar is hidden. With "separate window only" nothing at all shows here.
import { useEffect, useRef } from "preact/hooks";
import { t } from "../../app/i18n";
import { Icon } from "../../app/Icon";
import { IconButton } from "../../app/IconButton";
import { isPhone } from "../../mobile/device";
import { layoutRect, uiZoom } from "../../app/zoom";
import { openAiPanelWindow, panelWindowOpen } from "../bridge";
import { clearFinished, dispatchLocal, isActive, jobCounts, jobs, type AiJob, type JobAction } from "../jobs";
import { aiConfigured } from "../store";
import { AiPanel, ensureViews, summaryText } from "./AiPanel";
import { ResultStrip } from "./ResultStrip";
import {
  DOCK_MIN_HEIGHT,
  EDITOR_MIN_HEIGHT,
  dockHeight,
  dockOpen,
  panelPlace,
  setDockHeight,
  setDockOpen,
  setPanelPlace,
  sideAllowed,
} from "./panelState";

const KEY_STEP = 16;
const KEY_PAGE = 64;

const localAct = (job: AiJob, a: JobAction) => void dispatchLocal(job.id, a);

export function AiDock() {
  const list = jobs.value;
  const counts = jobCounts.value;
  const open = dockOpen.value;
  const rootRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Owner windows load the kind views with the first job (kind modules also register theirs when they load).
  const hasJobs = list.length > 0;
  useEffect(() => {
    if (hasJobs) ensureViews();
  }, [hasJobs]);

  if (!aiConfigured.value && !hasJobs) return null;
  // The panel may only show in its own window: no dock, notice or result strip in this window.
  if (panelPlace.value === "window") return null;

  if (panelWindowOpen.value) {
    return (
      <section class="aip-dock aip-dock--away" data-testid="ai-dock" data-state="window" aria-label={t("ai.panel.label", "AI tasks")}>
        <ResultStrip jobs={list} act={localAct} />
        <div class="aip-bar">
          <span class="aip-bar__away">
            <Icon name="pop-out" size="sm" />
            {t("ai.dock.away", "The AI panel is open in a separate window.")}
          </span>
          <button type="button" class="btn btn--ghost btn--sm" data-testid="ai-dock-focus" onClick={openAiPanelWindow}>
            {t("ai.dock.showWindow", "Show it")}
          </button>
        </div>
      </section>
    );
  }

  // The panel is a sidebar at the right of the window: results wait here under the editor while it is hidden.
  if (panelPlace.value === "side") {
    return open ? null : (
      <div class="aip-side-strip" data-testid="ai-dock-strip">
        <ResultStrip jobs={list} act={localAct} />
      </div>
    );
  }

  /** Largest body height that leaves the editor EDITOR_MIN_HEIGHT. */
  const maxHeight = (): number => {
    const body = bodyRef.current;
    const notes = rootRef.current?.parentElement;
    if (!body || !notes) return dockHeight.peek();
    // The page notes editor (the overall comment editor above it has a fixed share of the pane).
    const editor = [...notes.querySelectorAll<HTMLElement>(".notes-editor:not(.notes-overall__editor), .notes-cm:not(.notes-overall__cm)")].find((el) => !el.hidden);
    // Under the PDF (a window without the notes pane) the dock may take up to 60% of the pane.
    if (!editor) return Math.max(DOCK_MIN_HEIGHT, layoutRect(notes).height * 0.6);
    const room = layoutRect(editor).height - EDITOR_MIN_HEIGHT;
    return Math.max(DOCK_MIN_HEIGHT, layoutRect(body).height + Math.max(0, room));
  };

  const onResizePointerDown = (e: PointerEvent) => {
    const body = bodyRef.current;
    if (!body || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const z = uiZoom();
    const startY = e.clientY;
    const startH = layoutRect(body, z).height;
    const max = maxHeight();
    let h = startH;
    const move = (ev: PointerEvent) => {
      h = Math.min(max, Math.max(DOCK_MIN_HEIGHT, startH + (startY - ev.clientY) / z));
      dockHeight.value = Math.round(h);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDockHeight(h);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onResizeKey = (e: KeyboardEvent) => {
    const cur = bodyRef.current ? layoutRect(bodyRef.current).height : dockHeight.peek();
    let next: number | null = null;
    if (e.key === "ArrowUp") next = cur + KEY_STEP;
    else if (e.key === "ArrowDown") next = cur - KEY_STEP;
    else if (e.key === "PageUp") next = cur + KEY_PAGE;
    else if (e.key === "PageDown") next = cur - KEY_PAGE;
    else if (e.key === "Home") next = DOCK_MIN_HEIGHT;
    else if (e.key === "End") next = maxHeight();
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    setDockHeight(Math.min(maxHeight(), Math.max(DOCK_MIN_HEIGHT, next)));
  };

  const finished = list.some((j) => !isActive(j));
  const busy = counts.running > 0;
  return (
    <section
      ref={rootRef}
      class={open ? "aip-dock is-open" : "aip-dock"}
      data-testid="ai-dock"
      data-state={open ? "open" : "closed"}
      aria-label={t("ai.panel.label", "AI tasks")}
    >
      {open && (
        <div
          class="aip-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("ai.dock.resize", "Resize the AI panel")}
          aria-valuemin={DOCK_MIN_HEIGHT}
          aria-valuenow={dockHeight.value}
          tabIndex={0}
          onPointerDown={onResizePointerDown}
          onKeyDown={onResizeKey}
        />
      )}
      {/* Collapsed: results that came back wait right here, one line each (the open panel shows them as cards). */}
      {!open && <ResultStrip jobs={list} act={localAct} />}
      <div class="aip-bar">
        <button
          type="button"
          class="aip-bar__toggle"
          data-testid="ai-dock-toggle"
          aria-expanded={open}
          aria-controls={open ? "aip-dock-body" : undefined}
          title={open ? t("ai.dock.collapse", "Hide the AI panel") : t("ai.dock.expand", "Show the AI panel")}
          onClick={() => setDockOpen(!open)}
        >
          <Icon name={open ? "chevron-down" : "chevron-up"} size="sm" />
          <span class="aip-bar__name">{t("menu.ai", "AI")}</span>
          {busy && <span class="ai-spinner aip-bar__spin" aria-hidden="true" />}
          {counts.unseen > 0 && <span class={counts.failed ? "aip-dot aip-dot--bad" : "aip-dot"} aria-hidden="true" />}
          <span class="aip-bar__summary">{summaryText(counts)}</span>
        </button>
        {open && (
          <span class="aip-bar__acts">
            <button type="button" class="btn btn--ghost btn--sm" data-testid="ai-panel-clear" disabled={!finished} onClick={clearFinished}>
              {t("ai.panel.clear", "Clear finished")}
            </button>
            {!isPhone.value && (
              <IconButton
                icon="pop-out"
                size="sm"
                data-testid="ai-panel-popout"
                label={t("ai.panel.popout", "Open in a separate window")}
                onClick={openAiPanelWindow}
              />
            )}
            {sideAllowed.value && (
              <IconButton
                icon="panel-right"
                size="sm"
                data-testid="ai-panel-place-side"
                label={t("ai.panel.placeSide", "Move the AI panel to the right")}
                onClick={() => setPanelPlace("side")}
              />
            )}
          </span>
        )}
      </div>
      {open && (
        <div class="aip-dock__body" id="aip-dock-body" ref={bodyRef} style={{ height: `${dockHeight.value}px` }}>
          <AiPanel jobs={list} act={localAct} remote={false} followEnqueued dockHints />
        </div>
      )}
    </section>
  );
}
