// Electron platform detection (§12.0 `platform.isElectron`). The desktop shell's preload exposes
// window.pdfReviewerShell (contract: apps/electron/src/shellApi.ts); in a browser it does not exist.
// Everything Electron-specific in the web app branches on `electronShell` and stays in src/platform/.
import type { PdfReviewerShell } from "../../../electron/src/shellApi";

export type { PdfReviewerShell } from "../../../electron/src/shellApi";

function detect(): PdfReviewerShell | null {
  if (typeof window === "undefined") return null;
  const s = (window as unknown as { pdfReviewerShell?: PdfReviewerShell }).pdfReviewerShell;
  return s && s.platform?.isElectron === true ? s : null;
}

/** The shell API when running inside the Electron app, else null. */
export const electronShell: PdfReviewerShell | null = detect();

export const platform = { isElectron: electronShell !== null } as const;
