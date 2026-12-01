// Plain object config. `root` is pinned from this file's URL because on Windows a
// lowercase-drive cwd ("c:\...") makes vitest load itself twice and every suite fails
// with "Cannot read properties of undefined (reading 'config')".
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export default {
  root: dirname(fileURLToPath(import.meta.url)),
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/web/test/**/*.test.ts", "apps/electron/test/**/*.test.ts"],
  },
};
