// Copies the pdfjs-dist distribution (without source maps / types) into
// apps/web/public/pdfjs/<version>/ so pdf.js is served unbundled (spec §12.3).
import { cpSync, existsSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "apps/web/package.json"));
const pkgDir = dirname(require.resolve("pdfjs-dist/package.json"));
const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const outRoot = join(root, "apps/web/public/pdfjs");
const out = join(outRoot, version);
const stamp = join(out, ".copied");
if (existsSync(stamp)) process.exit(0);
rmSync(outRoot, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// Every auxiliary directory shipped with pdfjs-dist (spec §3): build, web viewer,
// cmaps, standard_fonts, iccs, wasm, image_decoders. Legacy build excluded.
const dirs = ["build", "web", "cmaps", "standard_fonts", "iccs", "wasm", "image_decoders"];
for (const d of dirs) {
  const src = join(pkgDir, d);
  if (!existsSync(src)) continue;
  cpSync(src, join(out, d), {
    recursive: true,
    filter: (p) => !p.endsWith(".map") && !p.endsWith(".d.mts") && !p.endsWith(".d.ts"),
  });
}
cpSync(join(pkgDir, "LICENSE"), join(out, "LICENSE"));
cpSync(stamp.replace(".copied", "LICENSE"), stamp);
console.log(`pdfjs-dist ${version} copied to ${out}`);
