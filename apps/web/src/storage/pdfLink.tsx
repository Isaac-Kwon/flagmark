// `#pdf=<URL>` links (§7.2): show the host and ask before fetching; the browser fetches with CORS, so only
// CORS-enabled URLs work. The fragment (not a query string) keeps the URL out of server logs, and it is
// cleared right away so a reload never refetches silently.
import { actions } from "../app/actions";
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";

/** The URL from a `#pdf=<URL>` fragment, or null when absent / not http(s). */
export function parsePdfLink(hash: string, base = "http://localhost/"): URL | null {
  const m = /^#pdf=(.+)$/.exec(hash);
  if (!m) return null;
  let raw = m[1];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* use as is */
  }
  try {
    const u = new URL(raw, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

/** File name for a downloaded PDF: last path segment, always ending in .pdf. */
export function nameFromUrl(u: URL): string {
  let n = "";
  try {
    n = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
  } catch {
    /* keep empty */
  }
  n = n.replace(/[\\/:*?"<>|]/g, "_") || "linked.pdf";
  return /\.pdf$/i.test(n) ? n : `${n}.pdf`;
}

async function fetchPdf(u: URL): Promise<File> {
  const res = await fetch(u.href, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const head = new TextDecoder().decode(await blob.slice(0, 1024).arrayBuffer());
  if (!head.includes("%PDF-")) throw new Error("not a PDF");
  return new File([blob], nameFromUrl(u), { type: "application/pdf" });
}

let handled = false;
export async function handlePdfLink(): Promise<void> {
  if (handled || typeof location === "undefined") return;
  handled = true;
  const u = parsePdfLink(location.hash, location.href);
  if (!u) return;
  history.replaceState(null, "", location.pathname + location.search);
  const choice = await choiceDialog({
    title: t("link.title", "Open a PDF from a link"),
    message: (
      <>
        <p>{t("link.message", "This link wants to download a PDF from {host}. Open it?", { host: u.host })}</p>
        <p class="dlg-note" data-testid="link-url" style={{ overflowWrap: "anywhere" }}>
          {u.href}
        </p>
      </>
    ),
    buttons: [
      { id: "open", label: t("link.open", "Open"), primary: true },
      { id: "cancel", label: t("common.cancel", "Cancel") },
    ],
  });
  if (choice !== "open") return;
  try {
    showStatus(t("link.fetching", "Downloading {host}...", { host: u.host }));
    await actions.openFile(await fetchPdf(u));
  } catch (err) {
    console.warn("pdf-reviewer: #pdf= download failed", err);
    await choiceDialog({
      title: t("link.failedTitle", "Could not download the PDF"),
      message: (
        <p>
          {t(
            "link.failed",
            "{host} did not allow the download (the site must permit cross-origin requests). Download the file and drag it onto this page.",
            { host: u.host },
          )}
        </p>
      ),
      buttons: [{ id: "ok", label: t("common.close", "Close"), primary: true }],
    });
  }
}
