// AI sidebar (docs/LLM.md A.6): the AI panel placed at the far right of a pane window, full height below the
// menubar, right of every pane. Same contents and rules as the dock (AiDock.tsx): this window's jobs, does not open
// by itself when a job is queued (results wait in the strip under the editor), hidden while the panel has its own
// window. Hidden it takes no space; "Show AI panel" (Alt+I) shows it again. Width: drag the left edge or use the
// arrow keys on it (panelState.ts keeps it).
import { useEffect } from "preact/hooks";
import { t } from "../../app/i18n";
import { IconButton } from "../../app/IconButton";
import { uiZoom } from "../../app/zoom";
import { openAiPanelWindow, panelWindowOpen } from "../bridge";
import { clearFinished, dispatchLocal, isActive, jobCounts, jobs, type AiJob, type JobAction } from "../jobs";
import { aiConfigured } from "../store";
import { AiPanel, ensureViews, summaryText } from "./AiPanel";
import { SIDE_MIN_WIDTH, dockOpen, panelPlace, setDockOpen, setPanelPlace, setSideWidth, sideMaxWidth, sideWidth } from "./panelState";

const KEY_STEP = 16;
const KEY_PAGE = 64;

const localAct = (job: AiJob, a: JobAction) => void dispatchLocal(job.id, a);

/** The sidebar is on screen in this window (App.tsx gives it its column only then). */
export function aiSidebarShown(): boolean {
  return panelPlace.value === "side" && dockOpen.value && !panelWindowOpen.value && (aiConfigured.value || jobs.value.length > 0);
}

export function AiSidebar() {
  const list = jobs.value;
  const counts = jobCounts.value;
  const shown = aiSidebarShown();

  const hasJobs = list.length > 0;
  useEffect(() => {
    if (hasJobs && shown) ensureViews();
  }, [hasJobs, shown]);

  // A narrower window may leave a stored width above half of it: keep it in range while showing.
  const width = Math.min(sideWidth.value, sideMaxWidth());

  if (!shown) return null;

  const clamp = (w: number) => Math.min(sideMaxWidth(), Math.max(SIDE_MIN_WIDTH, w));

  const onResizePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const z = uiZoom();
    const startX = e.clientX;
    const startW = width;
    let w = startW;
    const move = (ev: PointerEvent) => {
      // The handle is on the left edge: dragging left makes the sidebar wider.
      w = clamp(startW + (startX - ev.clientX) / z);
      sideWidth.value = Math.round(w);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setSideWidth(w);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Arrow keys move the divider, as on the pane resizer: left = wider sidebar.
  const onResizeKey = (e: KeyboardEvent) => {
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width + KEY_STEP;
    else if (e.key === "ArrowRight") next = width - KEY_STEP;
    else if (e.key === "PageUp") next = width + KEY_PAGE;
    else if (e.key === "PageDown") next = width - KEY_PAGE;
    else if (e.key === "Home") next = SIDE_MIN_WIDTH;
    else if (e.key === "End") next = sideMaxWidth();
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    setSideWidth(clamp(next));
  };

  const finished = list.some((j) => !isActive(j));
  const busy = counts.running > 0;
  return (
    <aside class="aip-side" data-testid="ai-sidebar" aria-label={t("ai.panel.label", "AI tasks")} style={{ width: `${width}px` }}>
      <div
        class="resizer aip-side__resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("ai.dock.resize", "Resize the AI panel")}
        aria-valuemin={SIDE_MIN_WIDTH}
        aria-valuemax={sideMaxWidth()}
        aria-valuenow={width}
        tabIndex={0}
        data-testid="ai-sidebar-resize"
        onPointerDown={onResizePointerDown}
        onKeyDown={onResizeKey}
      />
      <div class="aip-side__main">
        <header class="aip-side__head tb">
          <span class="aip-side__title">{t("menu.ai", "AI")}</span>
          {busy && <span class="ai-spinner aip-bar__spin" aria-hidden="true" />}
          {counts.unseen > 0 && <span class={counts.failed ? "aip-dot aip-dot--bad" : "aip-dot"} aria-hidden="true" />}
          <span class="tb-muted aip-side__summary">{summaryText(counts)}</span>
          <span class="tb-spacer" />
          <button type="button" class="btn btn--ghost btn--sm" data-testid="ai-panel-clear" disabled={!finished} onClick={clearFinished}>
            {t("ai.panel.clear", "Clear finished")}
          </button>
          <IconButton icon="pop-out" size="sm" data-testid="ai-panel-popout" label={t("ai.panel.popout", "Open in a separate window")} onClick={openAiPanelWindow} />
          <IconButton
            icon="panel-bottom"
            size="sm"
            data-testid="ai-panel-place-bottom"
            label={t("ai.panel.placeBottom", "Move the AI panel under the notes")}
            onClick={() => setPanelPlace("bottom")}
          />
          <IconButton icon="x" size="sm" data-testid="ai-sidebar-hide" label={t("ai.dock.collapse", "Hide the AI panel")} onClick={() => setDockOpen(false)} />
        </header>
        <div class="aip-side__body">
          <AiPanel jobs={list} act={localAct} remote={false} followEnqueued dockHints />
        </div>
      </div>
    </aside>
  );
}
