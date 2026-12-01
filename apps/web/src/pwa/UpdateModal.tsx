// Update modal (§12.3 steps 3-5, §12.4): one row per layer (web now; web + shell in Electron later) with
// version change, release notes of skipped versions (text only), sizes, progress and the final action.
import { useEffect } from "preact/hooks";
import { lang, t } from "../app/i18n";
import { Modal } from "../notes/dialog";
import { formatBytes, noteText } from "./manifest";
import type { UpdateLayer, UpdateProvider } from "./provider";

function Size(props: { bytes: number | null | undefined; testid: string }) {
  const b = props.bytes;
  return (
    <span data-testid={props.testid} data-bytes={b ?? ""}>
      {b == null ? "—" : formatBytes(b)}
    </span>
  );
}

function LayerRow({ layer, provider }: { layer: UpdateLayer; provider: UpdateProvider }) {
  const title = layer.id === "web" ? t("update.layerWeb", "Web app") : t("update.layerShell", "App (shell)");
  const z = layer.sizes;
  const p = layer.progress;
  return (
    <section class="upd-layer" data-layer={layer.id}>
      <h3 class="upd-title">
        {title}: <span data-testid="update-current">{layer.current}</span> → <strong data-testid="update-next">{layer.next}</strong>
      </h3>
      {layer.readyElsewhere ? (
        <p class="dlg-note">{t("update.readyElsewhere", "This version is already downloaded and active in another window. Reload this window to use it.")}</p>
      ) : null}
      {layer.notes.length > 0 && (
        <ul class="upd-notes" data-testid="update-notes">
          {layer.notes.map((n) => (
            <li key={n.version}>
              <strong>{n.version}</strong> <span class="upd-note-text">{noteText(n, lang.value)}</span>
            </li>
          ))}
        </ul>
      )}
      {!layer.readyElsewhere && (
        <table class="dlg-table upd-sizes">
          <tbody>
            <tr>
              <th scope="row">{t("update.sizeCurrent", "Current size")}</th>
              <td>
                <Size bytes={z?.current} testid="upd-size-current" />
              </td>
            </tr>
            <tr>
              <th scope="row">{t("update.sizeAfter", "Size after update")}</th>
              <td>
                <Size bytes={z?.after} testid="upd-size-after" />
              </td>
            </tr>
            <tr>
              <th scope="row">{t("update.sizeDownload", "Download size")}</th>
              <td>
                <Size bytes={z?.download} testid="upd-size-download" />{" "}
                {z && z.download > 0 && (
                  <span class="upd-gz" data-testid="upd-size-gz" data-bytes={z.downloadGz}>
                    {t("update.sizeGz", "(~{size} transferred, compressed)", { size: formatBytes(z.downloadGz) })}
                  </span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      )}
      {layer.phase === "downloading" && p && (
        <div class="upd-progress" data-testid="update-progress">
          <progress max={Math.max(p.total, 1)} value={p.bytes} />
          <span>
            {t("update.progress", "{done} / {total} · {files} of {filesTotal} files", {
              done: formatBytes(p.bytes),
              total: formatBytes(p.total),
              files: p.files,
              filesTotal: p.filesTotal,
            })}
          </span>
        </div>
      )}
      {layer.error && (
        <p class="upd-error" role="alert" data-testid="update-error">
          {layer.error}
        </p>
      )}
      <div class="dlg-actions">
        {(layer.phase === "available" || layer.phase === "error") && (
          <button type="button" class="btn btn--primary" data-autofocus data-testid="update-start" onClick={() => void provider.download(layer.id)}>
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

/** `checked`: opened by Help ▸ Check for updates…, so "up to date" is shown as the answer to that check. */
export function UpdateModal({ provider, checked = false, onClose }: { provider: UpdateProvider; checked?: boolean; onClose: () => void }) {
  const layers = provider.layers.value;
  const pending = layers.filter((l) => l.next);
  const key = pending.map((l) => `${l.next}:${l.phase}`).join(",");
  useEffect(() => {
    void provider.refreshDetails();
  }, [key]);

  const checking = layers.some((l) => l.phase === "checking");
  const failed = layers.find((l) => !l.next && l.phase === "error");
  const upToDate = checked && layers.length > 0 && layers.every((l) => l.phase === "uptodate");
  const state = checking ? "checking" : failed ? "error" : upToDate ? "uptodate" : layers.length === 0 ? "dev" : "idle";
  return (
    <Modal title={pending.length ? t("update.title", "Update available") : t("update.titleCheck", "Updates")} onClose={onClose}>
      <div data-testid="update-modal">
        {pending.map((l) => (
          <LayerRow key={l.id} layer={l} provider={provider} />
        ))}
        {pending.length === 0 && (
          <p class="dlg-body" role="status" data-testid="update-status" data-state={state}>
            {state === "checking"
              ? t("update.checking", "Checking for updates…")
              : state === "error"
                ? failed!.error
                : state === "uptodate"
                  ? t("update.upToDate", "You are using the latest version ({v}).", { v: layers[0]?.currentDetail ?? layers[0]?.current ?? "" })
                  : state === "dev"
                    ? t("update.devBuild", "Development build: updates are not checked.")
                    : // "Up to date" is only shown as the answer to a check (Help ▸ Check for updates…, Settings ▸ Updates).
                      t("update.noneWaiting", "No update is waiting. Check for updates in Settings ▸ Updates.")}
          </p>
        )}
        <div class="dlg-actions">
          <button type="button" class="btn" data-testid="update-later" data-autofocus={pending.length ? undefined : ""} onClick={onClose}>
            {pending.length ? t("update.later", "Later") : t("common.close", "Close")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
