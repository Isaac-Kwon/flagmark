// Settings ▸ Updates (§12.3): the running release (version · build · deploy time), [Check for updates], the result
// of that check, and — when a newer release is known — a button that opens the update modal. "Up to date" is only
// ever shown here, as the answer to a check started from this section. Help ▸ Check for updates… opens Settings
// scrolled to this section (requestSettingsSection("updates")).
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { summarize, type UpdateLayer } from "../pwa/provider";
import { openUpdateModal, updateProvider } from "../pwa/updates";

/** Section to reveal when the Settings dialog opens next. */
export const settingsSectionRequest = signal<"updates" | null>(null);
export function requestSettingsSection(s: "updates"): void {
  settingsSectionRequest.value = s;
}

const layerName = (l: UpdateLayer) => (l.id === "web" ? t("update.layerWeb", "Web app") : t("update.layerShell", "App (shell)"));

/** Text of the "open the update modal" button (the former header badge). */
function actionText(layers: UpdateLayer[]): string {
  const s = summarize(layers);
  if (s.phase === "downloading") return t("update.badgeProgress", "Updating {percent}%", { percent: s.percent ?? 0 });
  if (s.phase === "ready" || s.phase === "applying")
    return s.readyElsewhere ? t("update.badgeReadyElsewhere", "New version ready") : t("update.badgeReady", "Reload to update");
  return t("update.badge", "Update");
}

export function UpdatesSection(props: { close: () => void }) {
  const sectionRef = useRef<HTMLElement>(null);
  const checkRef = useRef<HTMLButtonElement>(null);
  /** A check was started from this section (only then "up to date" / errors are shown). */
  const [asked, setAsked] = useState(false);
  const layers = updateProvider.layers.value;
  const running = updateProvider.running;
  const multi = layers.length > 1;

  useEffect(() => {
    if (settingsSectionRequest.peek() !== "updates") return;
    settingsSectionRequest.value = null;
    // After the dialog's own autofocus.
    const id = setTimeout(() => {
      sectionRef.current?.scrollIntoView({ block: "start" });
      checkRef.current?.focus({ preventScroll: true });
    }, 30);
    return () => clearTimeout(id);
  }, []);

  const withNext = layers.filter((l) => l.next);
  const checking = layers.some((l) => l.phase === "checking");
  const errors = layers.filter((l) => l.phase === "error" && l.error);
  let state: "idle" | "checking" | "available" | "uptodate" | "error" = "idle";
  if (checking) state = "checking";
  else if (withNext.length > 0) state = "available";
  else if (asked && errors.length > 0) state = "error";
  else if (asked && layers.length > 0 && layers.every((l) => l.phase === "uptodate")) state = "uptodate";

  const check = () => {
    setAsked(true);
    void updateProvider.check({ manual: true });
  };

  return (
    <section class="set-section" aria-labelledby="set-h-updates" ref={sectionRef} data-testid="set-updates">
      <h3 class="set-heading" id="set-h-updates">
        {t("settings.updates", "Updates")}
      </h3>
      <div class="set-row">
        <div class="set-text">
          <span class="set-label">{t("settings.currentVersion", "Current version")}</span>
          {!running && <p class="set-hint">{t("update.devBuild", "Development build: updates are not checked.")}</p>}
        </div>
        <div class="set-control set-control--text" data-testid="update-current-release">
          {layers.length === 0 ? (
            <span>dev</span>
          ) : (
            layers.map((l) => (
              <span class="upd-release" key={l.id}>
                {multi && <span class="upd-release-layer">{layerName(l)}: </span>}
                {l.currentDetail ?? l.current}
              </span>
            ))
          )}
        </div>
      </div>
      <div class="set-row">
        <div class="set-text">
          <span class="set-label" id="set-update-status-label">
            {t("settings.updateStatus", "Status")}
          </span>
          <p class="set-hint upd-status" role="status" aria-live="polite" data-testid="update-status" data-state={state}>
            {state === "checking" && t("update.checking", "Checking for updates…")}
            {state === "uptodate" && (
              <>
                <Icon name="check" size="sm" /> {t("update.upToDate", "You are using the latest version ({v}).", { v: layers[0]?.currentDetail ?? layers[0]?.current ?? "" })}
              </>
            )}
            {state === "error" && errors.map((l) => <span key={l.id}>{(multi ? `${layerName(l)}: ` : "") + l.error}</span>)}
            {state === "available" &&
              withNext.map((l) => (
                <span key={l.id} class="upd-release">
                  {t("update.availableStatus", "Update available: {version}", { version: (multi ? `${layerName(l)} ` : "") + (l.nextDetail ?? l.next) })}
                </span>
              ))}
          </p>
        </div>
        <div class="set-control upd-actions">
          <button type="button" class="btn" ref={checkRef} data-testid="update-check" disabled={!running} aria-busy={checking} onClick={check}>
            <Icon name="refresh" size="sm" />
            {t("update.check", "Check for updates")}
          </button>
          {state === "available" && (
            <button
              type="button"
              class="btn btn--primary"
              data-testid="update-button"
              onClick={() => {
                props.close();
                openUpdateModal();
              }}
            >
              <Icon name="download" size="sm" />
              {actionText(layers)}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
