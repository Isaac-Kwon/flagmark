// Help ▸ Debug information…: copy or save usage info and logs for bug reports.
import { useEffect, useState } from "preact/hooks";
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { choiceDialog, openDialog } from "../notes/dialog";
import { saveTextFile } from "../storage/saveText";
import { collectDebugReport, collectLogs } from "./collect";
import { LOG_LEVELS, clearLog, formatLog, logConfig, logVersion, setLogLevel, startLogRecording, stopLogRecording, type LogLevel } from "./log";
import { debugFileName, debugReportText, type DebugReport } from "./report";
import { resetUsage } from "./usage";
import "./debug.css";

const SHOWN_LINES = 300;

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showStatus(t("debug.copied", "Copied"));
  } catch (err) {
    showStatus(t("debug.copyFailed", "Could not copy: {msg}", { msg: String(err) }), "error");
  }
}

async function save(name: string, text: string, mime: string, ext: string, description: string): Promise<void> {
  try {
    if (await saveTextFile(name, text, mime, ext, description)) showStatus(t("export.saved", "Saved {name}", { name }));
  } catch (err) {
    showStatus(t("export.saveFailed", "Could not save the file: {msg}", { msg: String(err) }), "error");
  }
}

function confirm(title: string, message: string, yes: string): Promise<boolean> {
  return choiceDialog({
    title,
    message: <p>{message}</p>,
    buttons: [
      { id: "no", label: t("common.cancel", "Cancel") },
      { id: "yes", label: yes, primary: true },
    ],
  }).then((c) => c === "yes");
}

/** What a level adds to the one below it (shown under the level select). */
function levelAbout(level: LogLevel): string {
  switch (level) {
    case "error":
      return t("debug.aboutError", "Errors: failed actions, uncaught errors, crashes of the desktop app's processes.");
    case "warn":
      return t("debug.aboutWarn", "Also warnings: things that went wrong but were worked around (PDF structure problems, SyncTeX, storage fallbacks).");
    case "info":
      return t("debug.aboutInfo", "Also app events: version, window, screen and settings; commands, dialogs, setting changes, documents opened and closed, windows, updates, exports, AI jobs.");
    case "debug":
      return t(
        "debug.aboutDebug",
        "Also every input: clicks (which button, where), focus, key combinations, scrolling, zoom, window size, drag and drop, page changes. Enough to replay what you did. Typed text, notes, PDF text and file names are never recorded, only how many characters were typed.",
      );
  }
}

function levelLabel(level: LogLevel): string {
  switch (level) {
    case "error": return t("debug.levelError", "Errors only");
    case "warn": return t("debug.levelWarn", "Warnings and errors");
    case "info": return t("debug.levelInfo", "Info (recommended)");
    case "debug": return t("debug.levelDebug", "Verbose (everything)");
  }
}

function DebugBody({ close }: { close: () => void }) {
  const [report, setReport] = useState<DebugReport | null>(null);
  const [logText, setLogText] = useState({ shown: "", full: "", total: 0, error: 0, warn: 0 });
  const [usageTick, setUsageTick] = useState(0);
  const version = logVersion.value;
  const cfg = logConfig.value;

  useEffect(() => {
    let live = true;
    void collectDebugReport().then((r) => live && setReport(r));
    return () => void (live = false);
  }, [usageTick, version]);
  useEffect(() => {
    let live = true;
    void collectLogs().then((entries) => {
      // Counts include the desktop shell's entries (merged by collectLogs).
      if (live)
        setLogText({
          shown: formatLog(entries.slice(-SHOWN_LINES)),
          full: formatLog(entries),
          total: entries.length,
          error: entries.filter((e) => e.level === "error").length,
          warn: entries.filter((e) => e.level === "warn").length,
        });
    });
    return () => void (live = false);
  }, [version]);

  const usageText = report ? debugReportText(report) : "";
  const counts = logText;
  const since = report?.usage.since;
  // Menu commands only: "app.start" / "doc.open" are events, not commands.
  const commands = report
    ? Object.entries(report.usage.counts)
        .filter(([id]) => id !== "app.start" && id !== "doc.open")
        .reduce((a, [, n]) => a + n, 0)
    : 0;

  return (
    <>
      <div class="dlg-body debug-dlg">
        <p class="set-hint">{t("debug.intro", "Usage info and logs help find problems. They stay on this device unless you save or copy them. They contain no PDFs, notes, file names or API keys.")}</p>
        <h3 class="debug-h">{t("debug.usageTitle", "Usage info")}</h3>
        <p class="dlg-note" data-testid="debug-usage-summary">
          {report
            ? t("debug.usageSummary", "Version {v} · {win} window · {n} commands counted since {since}", {
                v: report.app.webVersion,
                win: report.windowKind,
                n: String(commands),
                since: since ? new Date(since).toLocaleDateString() : "-",
              })
            : "…"}
        </p>
        <details>
          <summary>{t("debug.preview", "Preview")}</summary>
          <pre class="debug-pre" data-testid="debug-usage-pre">{usageText}</pre>
        </details>
        <div class="dlg-actions debug-actions">
          <button type="button" class="btn" data-testid="debug-reset-usage" onClick={async () => {
            if (await confirm(t("debug.resetTitle", "Reset counters?"), t("debug.resetMessage", "The command counters start again from zero."), t("debug.reset", "Reset counters"))) {
              resetUsage();
              setUsageTick((n) => n + 1);
            }
          }}>
            {t("debug.reset", "Reset counters")}
          </button>
          <button type="button" class="btn" data-testid="debug-copy-usage" disabled={!report} onClick={() => void copy(usageText)}>
            {t("debug.copy", "Copy")}
          </button>
          <button type="button" class="btn" data-testid="debug-save-usage" disabled={!report} onClick={() => void save(debugFileName("usage"), usageText, "application/json", ".json", "JSON")}>
            {t("debug.saveJson", "Save as JSON…")}
          </button>
        </div>
        <h3 class="debug-h">{t("debug.logTitle", "Logs")}</h3>
        <div class="debug-rec">
          <p class="dlg-note debug-rec-status" data-testid="debug-log-status">
            {cfg.recording
              ? t("debug.recSince", "Recording since {time} · {level}", {
                  time: cfg.since ? new Date(cfg.since).toLocaleString() : "-",
                  level: cfg.level,
                })
              : t("debug.recOff", "Not recording. Logging is off until you start it.")}
          </p>
          <label class="debug-rec-level">
            <span>{t("debug.level", "Level")}</span>
            {/* The level is fixed while recording, so one recording has one level; stop to change it. */}
            <select
              class="field"
              data-testid="debug-log-level"
              value={cfg.level}
              disabled={cfg.recording}
              title={cfg.recording ? t("debug.levelLocked", "Stop recording to change the level.") : undefined}
              onChange={(e) => setLogLevel((e.currentTarget as HTMLSelectElement).value as LogLevel)}
            >
              {LOG_LEVELS.map((l) => (
                <option value={l} selected={l === cfg.level}>{levelLabel(l)}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            class={cfg.recording ? "btn" : "btn btn--primary"}
            data-testid="debug-log-toggle"
            onClick={() => (cfg.recording ? stopLogRecording() : startLogRecording())}
          >
            {cfg.recording ? t("debug.recStop", "Stop recording") : t("debug.recStart", "Start recording")}
          </button>
        </div>
        <p class="set-hint" data-testid="debug-level-about">{levelAbout(cfg.level)}</p>
        <p class="set-hint">{t("debug.recHint", "While recording, console messages, errors and app events at the chosen level are kept on this device, also after a reload, until you stop. The desktop app records its own log with the same setting.")}</p>
        <p class="dlg-note" data-testid="debug-log-summary">
          {t("debug.logCounts", "{n} entries · {e} errors · {w} warnings", { n: String(counts.total), e: String(counts.error), w: String(counts.warn) })}
        </p>
        <pre class="debug-pre debug-log" data-testid="debug-log-pre">{logText.shown || t("debug.logEmptyRec", "No log entries. Start recording, reproduce the problem, then save the log.")}</pre>
        <div class="dlg-actions debug-actions">
          <button type="button" class="btn" data-testid="debug-clear-log" onClick={async () => {
            if (await confirm(t("debug.clearTitle", "Clear the log?"), t("debug.clearMessage", "All log entries are removed from this device."), t("debug.clear", "Clear"))) clearLog();
          }}>
            {t("debug.clear", "Clear")}
          </button>
          <button type="button" class="btn" data-testid="debug-copy-log" onClick={() => void copy(logText.full)}>
            {t("debug.copy", "Copy")}
          </button>
          <button type="button" class="btn" data-testid="debug-save-log" onClick={() => void save(debugFileName("log"), logText.full, "text/plain", ".txt", "Text")}>
            {t("debug.saveText", "Save as text…")}
          </button>
        </div>
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn btn--primary" data-autofocus onClick={close}>
          {t("common.close", "Close")}
        </button>
      </div>
    </>
  );
}

export function openDebugInfo(): Promise<null | true> {
  return openDialog<true>(t("debug.title", "Debug information"), (close) => <DebugBody close={() => close(true)} />, { medium: true });
}
