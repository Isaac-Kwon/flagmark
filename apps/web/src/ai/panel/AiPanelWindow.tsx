// The AI panel in its own window (?view=ai, docs/LLM.md A.6): the jobs of every app window of this browser
// profile, grouped by document, with actions sent back to the window that runs each job (bridge.ts). No menubar;
// a header bar with the counts, Clear finished and "Back to the notes pane".
import { useEffect, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { IconButton } from "../../app/IconButton";
import { DialogHost } from "../../notes/dialog";
import { actOn, dockBack, initAiBridge, remoteJobs } from "../bridge";
import { isActive, type AiJob } from "../jobs";
import { AiPanel, countJobs, summaryText } from "./AiPanel";
import "./views";

/** How long to wait for an app window to answer before saying none is open. */
const CONNECT_GRACE_MS = 2000;

export function AiPanelWindow() {
  useEffect(() => {
    initAiBridge();
    document.title = `${t("ai.window.title", "AI tasks")} — PDF Reviewer`;
  }, []);
  const [grace, setGrace] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setGrace(false), CONNECT_GRACE_MS);
    return () => clearTimeout(id);
  }, []);

  const owners = remoteJobs.value;
  const all: AiJob[] = [];
  for (const o of owners.values()) all.push(...o.jobs);
  const counts = countJobs(all);
  const finished = all.filter((j) => !isActive(j));
  const connected = owners.size > 0;

  return (
    <div class="aipw" data-testid="ai-panel-window">
      <header class="aipw-head tb">
        <h1 class="aipw-title">{t("ai.window.title", "AI tasks")}</h1>
        <span class="tb-muted aipw-summary">{connected ? summaryText(counts) : ""}</span>
        <span class="tb-spacer" />
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          data-testid="ai-panel-clear"
          disabled={!finished.length}
          onClick={() => finished.forEach((j) => actOn(j, { type: "remove" }))}
        >
          {t("ai.panel.clear", "Clear finished")}
        </button>
        <IconButton
          icon="pop-in"
          size="sm"
          data-testid="ai-panel-dockback"
          label={t("ai.panel.dockBack", "Back to the notes pane")}
          text={t("ai.panel.dockBack", "Back to the notes pane")}
          onClick={dockBack}
        />
      </header>
      <main class="aipw-body">
        {connected ? (
          <AiPanel jobs={all} act={actOn} remote />
        ) : (
          <div class="aip-empty aipw-wait" role="status">
            <p>
              {grace
                ? t("ai.window.connecting", "Connecting to the PDF Reviewer windows…")
                : t("ai.window.noOwner", "No PDF Reviewer window is open. AI tasks appear here when you start them in a window with a PDF.")}
            </p>
          </div>
        )}
      </main>
      <DialogHost />
    </div>
  );
}
