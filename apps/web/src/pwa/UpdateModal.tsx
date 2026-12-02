// Update modal (§12.3 steps 3-5, §12.4): one card per layer (web; web + shell in Electron). Each card always shows
// a table — current / latest version, status, current size, size after the update, download size, progress — plus
// the release notes of skipped versions, the npm package changes (so users can review new or updated
// dependencies before installing) and the layer's action. The footer has [Check for updates], the time of the
// last check and Close / Later.
import { useEffect, useState } from "preact/hooks";
import { lang, t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { Modal } from "../notes/dialog";
import { formatBytes, formatReleased, noteText } from "./manifest";
import type { PackageChange, PackageDiff } from "./packages";
import type { UpdateLayer, UpdateProvider } from "./provider";

function Size(props: { bytes: number | null | undefined; testid: string }) {
  const b = props.bytes;
  return (
    <span data-testid={props.testid} data-bytes={b ?? ""}>
      {b == null ? "—" : formatBytes(b)}
    </span>
  );
}

/** "0.2.0 · f4d4d03 · 2026-12-01 14:03" → the part after the version label (build · deploy time), if any. */
function detailSuffix(label: string, detail: string | null | undefined): string {
  if (!detail || detail === label) return "";
  return detail.startsWith(label) ? detail.slice(label.length).replace(/^ · /, "") : detail;
}

function percentOf(layer: UpdateLayer): number {
  if (layer.phase === "ready" || layer.phase === "applying" || layer.phase === "uptodate") return 100;
  const p = layer.progress;
  if (layer.phase === "downloading" && p && p.total > 0) return Math.min(100, Math.floor((100 * p.bytes) / p.total));
  return 0;
}

function statusText(layer: UpdateLayer): string {
  switch (layer.phase) {
    case "idle":
      return t("update.stateIdle", "Not checked yet");
    case "checking":
      return t("update.checking", "Checking for updates…");
    case "uptodate":
      return t("update.stateUpToDate", "Up to date");
    case "available":
      return t("update.stateAvailable", "Update available");
    case "downloading":
      return t("update.stateDownloading", "Downloading… {percent}%", { percent: percentOf(layer) });
    case "ready":
      if (layer.readyElsewhere) return t("update.stateReadyElsewhere", "Ready (active in another window)");
      if (layer.finalAction === "open-download-page") return t("update.stateDownloadPage", "Available on the download page");
      return layer.finalAction === "restart"
        ? t("update.stateReadyRestart", "Downloaded: restart to finish")
        : t("update.stateReadyReload", "Downloaded: reload to finish");
    case "applying":
      return t("update.stateApplying", "Installing…");
    case "error":
      return t("update.stateError", "Error");
  }
}

function progressText(layer: UpdateLayer): string {
  const p = layer.progress;
  if (layer.phase === "downloading" && p)
    return t("update.progress", "{done} / {total} · {files} of {filesTotal} files", {
      done: formatBytes(p.bytes),
      total: formatBytes(p.total),
      files: p.files,
      filesTotal: p.filesTotal,
    });
  if (layer.phase === "ready" || layer.phase === "applying") return t("update.progressDone", "Download complete");
  if (layer.phase === "uptodate") return t("update.progressNone", "Nothing to download");
  if (layer.next && layer.sizes) return t("update.progressWaiting", "Not started ({size} to download)", { size: formatBytes(layer.sizes.download) });
  return "—";
}

function changeKind(c: PackageChange): "added" | "removed" | "changed" {
  return c.from.length === 0 ? "added" : c.to.length === 0 ? "removed" : "changed";
}

/** npm packages added, removed or re-versioned by this update (transitive dependencies included). */
function PackageChanges({ diff }: { diff: PackageDiff | null }) {
  const count = (k: ReturnType<typeof changeKind>) => (diff ?? []).filter((c) => changeKind(c) === k).length;
  return (
    <div class="upd-notes-box upd-pkgs" data-testid="update-packages" data-count={diff ? diff.length : ""}>
      <h4 class="upd-notes-title">{t("update.packagesTitle", "Package changes")}</h4>
      {diff == null ? (
        <p class="upd-sub upd-pkgs-msg">{t("update.packagesUnknown", "The package list of this update is not available.")}</p>
      ) : diff.length === 0 ? (
        <p class="upd-sub upd-pkgs-msg">{t("update.packagesNone", "No npm packages are added, removed or changed.")}</p>
      ) : (
        <>
          <p class="upd-sub upd-pkgs-msg">
            {t("update.packagesSummary", "{added} added · {changed} updated · {removed} removed (npm, including dependencies)", {
              added: count("added"),
              changed: count("changed"),
              removed: count("removed"),
            })}
          </p>
          <ul class="upd-pkgs-list">
            {diff.map((c) => {
              const kind = changeKind(c);
              return (
                <li key={c.name} data-kind={kind}>
                  <span class="upd-pkg-kind">
                    {kind === "added" ? t("update.pkgAdded", "Added") : kind === "removed" ? t("update.pkgRemoved", "Removed") : t("update.pkgUpdated", "Updated")}
                  </span>
                  <code class="upd-pkg-name">{c.name}</code>
                  <span class="upd-pkg-ver">
                    {kind === "added" ? c.to.join(", ") : kind === "removed" ? c.from.join(", ") : `${c.from.join(", ")} → ${c.to.join(", ")}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function LayerRow({ layer, provider, multi }: { layer: UpdateLayer; provider: UpdateProvider; multi: boolean }) {
  const title = layer.id === "web" ? t("update.layerWeb", "Web app") : t("update.layerShell", "App (shell)");
  const z = layer.sizes;
  const next = layer.next;
  const pct = percentOf(layer);
  const curSuffix = detailSuffix(layer.current, layer.currentDetail);
  const nextSuffix = next ? detailSuffix(next, layer.nextDetail) : "";
  return (
    <section class="upd-layer" data-layer={layer.id} data-phase={layer.phase}>
      {multi && <h3 class="upd-title">{title}</h3>}
      {layer.readyElsewhere ? (
        <p class="dlg-note">{t("update.readyElsewhere", "This version is already downloaded and active in another window. Reload this window to use it.")}</p>
      ) : null}
      <table class="dlg-table upd-table">
        <tbody>
          <tr>
            <th scope="row">{t("update.versionCurrent", "Current version")}</th>
            <td>
              <span data-testid="update-current">{layer.current}</span>
              {curSuffix && <span class="upd-sub"> · {curSuffix}</span>}
            </td>
          </tr>
          <tr>
            <th scope="row">{t("update.versionLatest", "Latest version")}</th>
            <td>
              {next ? (
                <>
                  <strong class="upd-next" data-testid="update-next">
                    {next}
                  </strong>
                  {nextSuffix && <span class="upd-sub"> · {nextSuffix}</span>}
                </>
              ) : layer.phase === "uptodate" ? (
                <span class="upd-sub">{t("update.sameAsCurrent", "Same as current")}</span>
              ) : (
                "—"
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">{t("settings.updateStatus", "Status")}</th>
            <td>
              <span class="upd-state" data-state={layer.phase} data-testid="upd-layer-status">
                {layer.phase === "uptodate" && <Icon name="check" size="sm" />}
                {statusText(layer)}
              </span>
            </td>
          </tr>
          <tr>
            <th scope="row">{t("update.sizeCurrent", "Current size")}</th>
            <td>
              <Size bytes={z?.current} testid="upd-size-current" />
            </td>
          </tr>
          <tr>
            <th scope="row">{t("update.sizeAfter", "Size after update")}</th>
            <td>
              <Size bytes={next ? z?.after : null} testid="upd-size-after" />
              {next && z?.current != null && z.after !== z.current && (
                <span class="upd-sub">
                  {" "}
                  ({z.after > z.current ? "+" : "−"}
                  {formatBytes(Math.abs(z.after - z.current))})
                </span>
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">{t("update.sizeDownload", "Download size")}</th>
            <td>
              <Size bytes={next ? z?.download : null} testid="upd-size-download" />
              {next && z && z.download > 0 && (
                <span class="upd-gz" data-testid="upd-size-gz" data-bytes={z.downloadGz}>
                  {" "}
                  {t("update.sizeGz", "(~{size} transferred, compressed)", { size: formatBytes(z.downloadGz) })}
                  {" · "}
                  {t("update.fileCount", "{n} files", { n: z.downloadFiles })}
                </span>
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">{t("update.progressLabel", "Progress")}</th>
            <td>
              <div class="upd-progress" data-testid="update-progress" data-phase={layer.phase}>
                <progress max={100} value={pct} aria-label={t("update.progressLabel", "Progress")} />
                <span class="upd-progress-text">
                  <span class="upd-pct">{pct}%</span> {progressText(layer)}
                </span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      {layer.notes.length > 0 && (
        <div class="upd-notes-box">
          <h4 class="upd-notes-title">{t("update.notesTitle", "What's new")}</h4>
          <ul class="upd-notes" data-testid="update-notes">
            {layer.notes.map((n) => (
              <li key={n.version}>
                <strong>{n.version}</strong>
                {n.date ? <span class="upd-sub"> · {formatReleased(n.date)}</span> : null} <span class="upd-note-text">{noteText(n, lang.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {next && !layer.readyElsewhere && <PackageChanges diff={layer.packages} />}
      {layer.error && (
        <p class="upd-error" role="alert" data-testid="update-error">
          {layer.error}
        </p>
      )}
      <div class="dlg-actions">
        {(layer.phase === "available" || (layer.phase === "error" && next)) && (
          <button type="button" class="btn btn--primary" data-autofocus data-testid="update-start" onClick={() => void provider.download(layer.id)}>
            <Icon name="download" size="sm" />
            {layer.phase === "error" ? t("update.retry", "Retry") : t("update.start", "Update")}
          </button>
        )}
        {layer.phase === "downloading" && (
          <button type="button" class="btn" data-testid="update-cancel" onClick={() => provider.cancel(layer.id)}>
            {t("common.cancel", "Cancel")}
          </button>
        )}
        {(layer.phase === "ready" || layer.phase === "applying") && (
          <button
            type="button"
            class="btn btn--primary"
            data-autofocus
            data-testid="update-apply"
            disabled={layer.phase === "applying"}
            onClick={() => void provider.apply(layer.id)}
          >
            {layer.finalAction === "restart"
              ? t("update.restart", "Restart")
              : layer.finalAction === "open-download-page"
                ? t("update.openDownload", "Open download page")
                : t("update.reload", "Reload")}
          </button>
        )}
      </div>
    </section>
  );
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString(lang.value, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function UpdateModal({ provider, onClose }: { provider: UpdateProvider; onClose: () => void }) {
  const layers = provider.layers.value;
  const lastCheck = provider.lastCheck;
  const pending = layers.filter((l) => l.next);
  // Re-read sizes whenever a layer's release or phase changes (also the current size while up to date).
  const key = layers.map((l) => `${l.id}:${l.next}:${l.phase}`).join(",");
  useEffect(() => {
    void provider.refreshDetails();
  }, [key]);
  // Re-render the "last checked" time once a minute while open.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const checking = layers.some((l) => l.phase === "checking");
  const busy = layers.some((l) => l.phase === "downloading" || l.phase === "applying");
  const failed = layers.find((l) => !l.next && l.phase === "error");
  const dev = layers.length === 0;
  const state = dev
    ? "dev"
    : checking
      ? "checking"
      : pending.length
        ? "available"
        : failed
          ? "error"
          : layers.every((l) => l.phase === "uptodate")
            ? "uptodate"
            : "idle";
  const current = layers[0]?.currentDetail ?? layers[0]?.current ?? "";
  const multi = layers.length > 1;

  return (
    <Modal medium title={pending.length ? t("update.title", "Update available") : t("update.titleCheck", "Updates")} onClose={onClose}>
      <div class="upd-modal" data-testid="update-modal">
        <p class="upd-summary" role="status" aria-live="polite" data-testid="update-status" data-state={state}>
          {state === "uptodate" && <Icon name="check" size="sm" />}
          {state === "dev"
            ? t("update.devBuild", "Development build: updates are not checked.")
            : state === "checking"
              ? t("update.checking", "Checking for updates…")
              : state === "available"
                ? pending.map((l) => t("update.availableStatus", "Update available: {version}", { version: (multi ? `${l.id === "web" ? t("update.layerWeb", "Web app") : t("update.layerShell", "App (shell)")} ` : "") + (l.nextDetail ?? l.next) })).join(" · ")
                : state === "error"
                  ? failed!.error
                  : state === "uptodate"
                    ? t("update.upToDate", "You are using the latest version ({v}).", { v: current })
                    : t("update.notChecked", "Not checked yet. Press “Check for updates”.")}
        </p>
        {layers.map((l) => (
          <LayerRow key={l.id} layer={l} provider={provider} multi={multi} />
        ))}
        <div class="dlg-actions upd-foot">
          <span class="upd-last" data-testid="update-last-check">
            {t("update.lastChecked", "Last checked: {time}", { time: lastCheck ? formatTime(lastCheck) : t("update.never", "never") })}
            <br />
            <span class="upd-sub">{t("update.autoCheck", "Checked automatically at start-up and every hour.")}</span>
          </span>
          <button
            type="button"
            class="btn"
            data-testid="update-modal-check"
            disabled={dev || checking || busy}
            aria-busy={checking}
            onClick={() => void provider.check({ manual: true }).then(() => provider.refreshDetails())}
          >
            <Icon name="refresh" size="sm" />
            {t("update.check", "Check for updates")}
          </button>
          <button type="button" class="btn" data-testid="update-later" data-autofocus={pending.length ? undefined : ""} onClick={onClose}>
            {pending.length ? t("update.later", "Later") : t("common.close", "Close")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
