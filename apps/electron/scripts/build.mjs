// Builds the Electron shell into apps/electron/dist:
//   dist/main.js, dist/preload.js   bundled with rolldown (CommonJS; electron stays external)
//   dist/web/                       the embedded web layer: apps/web/dist files listed in release-manifest.json
//   dist/build-info.json            build settings read by the main process (WEB_UPDATE_URL, mac signing,
//                                   the shell's npm package list)
//   dist/shell-packages.json        the same package list, uploaded as a Release asset (release-shell.yml) so
//                                   older shells can show the package changes before updating
//
// Run `npm run build` (web, BASE_PATH=/pdf-reviewer/) first. Usage: node apps/electron/scripts/build.mjs
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { shellPackages } from "../../../scripts/package-inventory.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const webDist = resolve(root, "../web/dist");
const out = join(root, "dist");
const require = createRequire(import.meta.url);

function fail(msg) {
  console.error(`electron build: ${msg}`);
  process.exit(1);
}

// 1. Embedded web layer ------------------------------------------------------------------------------------
const manifestPath = join(webDist, "release-manifest.json");
if (!existsSync(manifestPath)) fail(`${manifestPath} not found. Build the web app first: npm run build`);
const manifestBytes = readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes.toString("utf8"));
const index = readFileSync(join(webDist, "index.html"), "utf8");
// The shell serves the web layer at app://pdf-reviewer/pdf-reviewer/ (permanent origin + path, §12.4).
if (!index.includes('src="/pdf-reviewer/assets/')) fail("apps/web/dist was not built with BASE_PATH=/pdf-reviewer/");

rmSync(out, { recursive: true, force: true });
const webOut = join(out, "web");
for (const f of manifest.files) {
  const src = join(webDist, ...f.path.split("/"));
  const buf = readFileSync(src);
  if (createHash("sha256").update(buf).digest("hex") !== f.sha256) fail(`${f.path} does not match release-manifest.json (stale dist?)`);
  const dst = join(webOut, ...f.path.split("/"));
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}
writeFileSync(join(webOut, "release-manifest.json"), manifestBytes);
if (existsSync(`${manifestPath}.sig`)) copyFileSync(`${manifestPath}.sig`, join(webOut, "release-manifest.json.sig"));
console.log(`electron build: embedded web layer ${manifest.version}+${manifest.build} (${manifest.files.length} files)`);

// 2. Main + preload bundles --------------------------------------------------------------------------------
let hasUpdater = true;
try {
  require.resolve("electron-updater", { paths: [root] });
} catch {
  hasUpdater = false;
  console.warn("electron build: electron-updater is not installed; shell auto-update will report 'unavailable'.");
}

const { build } = await import("rolldown");
const external = (id) => id === "electron" || id.startsWith("electron/") || (!hasUpdater && id === "electron-updater");
for (const [name, input] of [
  ["main", "src/main.ts"],
  ["preload", "src/preload.ts"],
]) {
  await build({
    input: join(root, input),
    platform: "node",
    external,
    logLevel: "warn",
    output: { file: join(out, `${name}.js`), format: "cjs", sourcemap: false, minify: false },
  });
}

// 3. Build settings ----------------------------------------------------------------------------------------
// npm packages the shell ships: the Electron runtime and what rolldown bundled from node_modules.
const packages = shellPackages({ withUpdater: hasUpdater });
const info = {
  webUpdateUrl: process.env.WEB_UPDATE_URL || undefined,
  macSigned: process.env.PDF_REVIEWER_MAC_SIGNED === "1",
  packages,
};
writeFileSync(join(out, "build-info.json"), JSON.stringify(info, null, 1) + "\n");
writeFileSync(join(out, "shell-packages.json"), JSON.stringify(packages, null, 1) + "\n");
console.log("electron build: dist/main.js, dist/preload.js written");
