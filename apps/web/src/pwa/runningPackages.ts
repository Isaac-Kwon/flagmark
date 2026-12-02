// Packages of the running web layer, compiled in by vite.config.ts (__APP_PACKAGES__). Kept apart from
// ./packages.ts, which the Electron main process imports and which must not reference the web-only define.
import { parsePackageList } from "./packages";

/** Null where the define is absent (unit tests). */
export const RUNNING_PACKAGES: string[] | null = typeof __APP_PACKAGES__ !== "undefined" ? parsePackageList(__APP_PACKAGES__) : null;
