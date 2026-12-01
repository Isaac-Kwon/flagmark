// This window's role in a multi-window session (§5). Decided once from the URL; dependency-free so that
// low-level modules (persistence) can ask without import cycles. Protocol: see ./protocol.ts.
import { parseRole, type WindowRole } from "./protocol";

export const windowRole: WindowRole = parseRole(typeof location === "undefined" ? "" : location.search);

/**
 * False in detached pane windows and the full-view window: they mirror the main window's state and must never
 * persist it.
 */
export function isStateOwner(): boolean {
  return windowRole.kind === "main" || windowRole.kind === "incoming";
}

/** A detached pane window or the full-view window (both belong to a main window's session). */
export function isSecondaryWindow(): boolean {
  return !isStateOwner();
}

/** Session id this secondary window was opened for (null in main windows). */
export function roleSessionId(): string | null {
  return windowRole.kind === "detached" || windowRole.kind === "viewer" ? windowRole.sessionId : null;
}
