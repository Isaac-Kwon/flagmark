import type { Plugin } from "vite";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Regenerates public/THIRD_PARTY_NOTICES.txt before every build / dev start (spec §12.7). */
export function noticesPlugin(): Plugin {
  return {
    name: "pdf-reviewer:notices",
    buildStart() {
      const script = fileURLToPath(new URL("../../../scripts/third-party-notices.mjs", import.meta.url));
      execFileSync(process.execPath, [script], { stdio: "inherit" });
    },
  };
}
