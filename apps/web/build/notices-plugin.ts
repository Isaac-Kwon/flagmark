import type { Plugin } from "vite";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const OSS_ID = "virtual:oss-list";
const RESOLVED_OSS_ID = "\0" + OSS_ID;

/**
 * Regenerates public/THIRD_PARTY_NOTICES.txt before every build / dev start (spec §12.7), and serves
 * `virtual:oss-list` (the same components as a short { name, version, license } list for the About dialog).
 */
export function noticesPlugin(): Plugin {
  const script = fileURLToPath(new URL("../../../scripts/third-party-notices.mjs", import.meta.url));
  return {
    name: "pdf-reviewer:notices",
    buildStart() {
      execFileSync(process.execPath, [script], { stdio: "inherit" });
    },
    resolveId(id) {
      return id === OSS_ID ? RESOLVED_OSS_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_OSS_ID) return null;
      const json = execFileSync(process.execPath, [script, "--oss-json"], { encoding: "utf8" });
      return `export default ${json};\n`;
    },
  };
}
