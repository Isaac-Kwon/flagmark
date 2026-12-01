// This window's role in a multi-window session (§5). Decided once from the URL; dependency-free so that
// low-level modules (persistence) can ask without import cycles. Protocol: see ./protocol.ts.
import { parseRole, type WindowRole } from "./protocol";

export const windowRole: WindowRole = parseRole(typeof location === "undefined" ? "" : location.search);

/** False in detached pane windows: they mirror the main window's state and must never persist it. */
export function isStateOwner(): boolean {
  return windowRole.kind !== "detached";
}
