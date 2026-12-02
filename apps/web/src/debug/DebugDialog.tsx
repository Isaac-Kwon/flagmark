// Help ▸ Debug information…: copy or save usage info and logs for bug reports.
import { useEffect, useMemo, useState } from "preact/hooks";
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { choiceDialog, openDialog } from "../notes/dialog";
import { saveTextFile } from "../storage/saveText";
import { collectDebugReport, collectLogs } from "./collect";
import { LOG_LEVELS, clearLog, formatLog, logConfig, logVersion, setLogLevel, startLogRecording, stopLogRecording, type LogLevel } from "./log";
import { debugFileName, debugReportText, type DebugReport } from "./report";
import { SCRUB_CATEGORIES, applyScrub, findSensitive, type Finding, type ScrubCategory } from "./scrub";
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

function categoryLabel(c: ScrubCategory): string {
  switch (c) {
    case "userPath": return t("debug.scrub.cat.userPath", "User name in paths");
    case "fileName": return t("debug.scrub.cat.fileName", "File names");
    case "email": return t("debug.scrub.cat.email", "E-mail addresses");
    case "ip": return t("debug.scrub.cat.ip", "IP addresses");
    case "host": return t("debug.scrub.cat.host", "Server names");
    case "url": return t("debug.scrub.cat.url", "Web addresses");
    case "aiError": return t("debug.scrub.cat.aiError", "AI server error text");
    case "pdfWarning": return t("debug.scrub.cat.pdfWarning", "PDF warnings (font names)");
    case "modelName": return t("debug.scrub.cat.modelName", "AI model names");
    case "timezone": return t("debug.scrub.cat.timezone", "Time zone");
    case "userAgent": return t("debug.scrub.cat.userAgent", "Browser details (user agent)");
  }
}

function clip(s: string, n = 80): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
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

  const rawUsage = report ? debugReportText(report) : "";
  const [hiding, setHiding] = useState(false);
  // Per-finding overrides of the default; absent means finding.defaultMasked.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const findings = useMemo<Finding[]>(() => findSensitive([rawUsage, logText.full]), [rawUsage, logText.full]);
  const isMasked = (f: Finding) => overrides[f.id] ?? f.defaultMasked;
  const maskedSet = useMemo(() => new Set(findings.filter((f) => overrides[f.id] ?? f.defaultMasked).map((f) => f.id)), [findings, overrides]);
  const scrub = (text: string) => (hiding && findings.length ? applyScrub(text, findings, maskedSet) : text);
  const usageText = useMemo(() => scrub(rawUsage), [rawUsage, hiding, findings, maskedSet]);
  const logFull = useMemo(() => scrub(logText.full), [logText.full, hiding, findings, maskedSet]);
  const logShown = useMemo(() => scrub(logText.shown), [logText.shown, hiding, findings, maskedSet]);
  const setItems = (items: Finding[], on: boolean) => setOverrides((o) => ({ ...o, ...Object.fromEntries(items.map((f) => [f.id, on])) }));
  const hiddenCount = findings.filter(isMasked).length;
  const groups = SCRUB_CATEGORIES.map((c) => ({ c, items: findings.filter((f) => f.category === c) })).filter((g) => g.items.length);
  const scrubMarker = hiding ? (
    <span class="debug-scrub-ok" data-testid="debug-scrub-state">{t("debug.scrub.hiddenMark", "Personal info hidden")}</span>
  ) : findings.length ? (
    <span class="debug-scrub-warn" data-testid="debug-scrub-state">{t("debug.scrub.notHidden", "Not hidden: {n} possible personal items", { n: String(findings.length) })}</span>
  ) : null;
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
        <p class="set-hint">{t("debug.intro2", "Usage info and logs help find problems. They stay on this device unless you save or copy them. They never contain PDFs, notes or API keys; use Hide personal info before sharing them to remove user names, file names and addresses that error messages can contain.")}</p>
        <h3 class="debug-h">{t("debug.scrub.title", "Personal info")}</h3>
        <div class="debug-scrub-top">
          <p class="dlg-note" data-testid="debug-scrub-summary">
            {hiding
              ? t("debug.scrub.hiddenSummary", "{n} items hidden", { n: String(hiddenCount) })
              : findings.length
                ? t("debug.scrub.found", "Found {n} items that may be personal (user names in paths, file names, addresses…)", { n: String(findings.length) })
                : t("debug.scrub.none", "Nothing that looks personal was found.")}
          </p>
          <button type="button" class={!hiding && findings.length ? "btn btn--primary" : "btn"} data-testid="debug-scrub-hide" onClick={() => setHiding(!hiding)}>
            {hiding ? t("debug.scrub.showAll", "Show all as is") : t("debug.scrub.hide", "Hide personal info")}
          </button>
        </div>
        {hiding && groups.length > 0 && (
          <>
            <p class="set-hint">{t("debug.scrub.hint", "Uncheck an item to include it as is, if it matters for the bug. The same value always gets the same placeholder, so it can still be followed through the log.")}</p>
            <div class="debug-scrub-list" data-testid="debug-scrub-list">
              {groups.map(({ c, items }) => {
                const n = items.filter(isMasked).length;
                return (
                  <div class="debug-scrub-group">
                    <label class="debug-scrub-cat">
                      <input
                        type="checkbox"
                        data-testid="debug-scrub-cat"
                        data-category={c}
                        checked={n === items.length}
                        ref={(el) => { if (el) el.indeterminate = n > 0 && n < items.length; }}
                        onChange={(e) => setItems(items, (e.currentTarget as HTMLInputElement).checked)}
                      />
                      <strong>{categoryLabel(c)}</strong> <span class="set-hint">({items.length})</span>
                    </label>
                    {items.map((f) => (
                      <label class="debug-scrub-item" data-testid="debug-scrub-item" data-category={c} title={f.original}>
                        <input type="checkbox" checked={isMasked(f)} onChange={(e) => setItems([f], (e.currentTarget as HTMLInputElement).checked)} />
                        <code>{clip(f.original)} → {f.replacement} (×{f.count})</code>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          </>
        )}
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
          {scrubMarker}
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
        <pre class="debug-pre debug-log" data-testid="debug-log-pre">{logShown || t("debug.logEmptyRec", "No log entries. Start recording, reproduce the problem, then save the log.")}</pre>
        <div class="dlg-actions debug-actions">
          {scrubMarker}
          <button type="button" class="btn" data-testid="debug-clear-log" onClick={async () => {
            if (await confirm(t("debug.clearTitle", "Clear the log?"), t("debug.clearMessage", "All log entries are removed from this device."), t("debug.clear", "Clear"))) clearLog();
          }}>
            {t("debug.clear", "Clear")}
          </button>
          <button type="button" class="btn" data-testid="debug-copy-log" onClick={() => void copy(logFull)}>
            {t("debug.copy", "Copy")}
          </button>
          <button type="button" class="btn" data-testid="debug-save-log" onClick={() => void save(debugFileName("log"), logFull, "text/plain", ".txt", "Text")}>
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
