// Types for scripts/package-inventory.mjs (imported by apps/web/vite.config.ts and tests).
export function runtimePackages(lock: { packages: Record<string, unknown> }, workspace: string, roots: string[], leaves?: string[]): string[];
export function webPackages(lockPath?: string | URL): string[];
export function shellPackages(opts?: { withUpdater?: boolean }, lockPath?: string | URL): string[];
