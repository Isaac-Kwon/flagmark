// Home Screen install state on iPhone / iPad.
import { isIOSLike } from "../notes/keys";

/** Running as an installed app (Home Screen web app / installed PWA), not in a browser tab. */
export function isStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
}

/**
 * iPhone / iPad browser tab: PDFs do not load there, only in the app added to the Home Screen, so the open screen
 * shows the install steps instead of the Open button.
 */
export function needsHomeScreenInstall(): boolean {
  return isIOSLike() && !isStandalone();
}
