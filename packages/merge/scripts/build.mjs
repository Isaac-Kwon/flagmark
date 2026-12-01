// Bundle src/bin.ts and src/index.ts (inlining @pdf-reviewer/core) into dist/ with rolldown,
// which is already installed through vite. Type declarations: `tsc -p packages/merge` only type-checks;
// publishing declarations is a later step.
import { rolldown } from "rolldown";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = await rolldown({
  input: { bin: resolve(root, "src/bin.ts"), index: resolve(root, "src/index.ts") },
  platform: "node",
  external: [/^node:/],
});
await bundle.write({ dir: resolve(root, "dist"), format: "esm", entryFileNames: "[name].js", chunkFileNames: "chunk-[hash].js" });
await bundle.close();
console.log("built packages/merge/dist");
