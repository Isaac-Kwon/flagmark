// Wires the AI job queue (jobs.ts) to the app: the open document, Go to page, and the panel window bridge.
// Imported once at startup by ai/menu.ts.
import { doc } from "../app/state";
import { t } from "../app/i18n";
import { goToPage } from "../notes/controller";
import { initAiBridge } from "./bridge";
import { jobHost } from "./jobs";

jobHost.docSha = () => doc.peek()?.sha256 ?? null;
jobHost.docName = () => doc.peek()?.fileName ?? "";
jobHost.goto = (page) => void goToPage(page);
jobHost.docGoneText = () => t("ai.job.docGone", "The document of this task is no longer open in this window.");

initAiBridge();
