import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { manifestPlugin } from "./build/manifest-plugin.ts";
import { BUILD_PLACEHOLDER, COMMIT_PLACEHOLDER, RELEASED_PLACEHOLDER, releasePlugin } from "./build/release-plugin.ts";
import { noticesPlugin } from "./build/notices-plugin.ts";
import { CSP } from "./build/csp.ts";
import { webPackages } from "../../scripts/package-inventory.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const PDFJS_VERSION: string = JSON.parse(
  readFileSync(require.resolve("pdfjs-dist/package.json"), "utf8"),
).version;
const APP_VERSION: string = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8")).version;
const BASE_PATH = process.env.BASE_PATH ?? "/pdf-reviewer/";
// npm packages this release ships (transitive, from package-lock.json): compiled in for the running app and
// written to release-manifest.json, so the update modal can list package changes between two releases.
const APP_PACKAGES: string[] = webPackages();

// Spec §7.2. Injected as <meta> only in production builds (dev server needs ws: for HMR). The string lives in
// build/csp.ts so the Electron shell sends the identical policy as a response header (§12.4).
export { CSP };

function copyPdfjs(): Plugin {
  return {
    name: "pdf-reviewer:copy-pdfjs",
    buildStart() {
      execFileSync(process.execPath, [resolve(here, "../../scripts/copy-pdfjs.mjs")], { stdio: "inherit" });
    },
  };
}

/**
 * scripts/check-hash-stability.mjs sets PDF_REVIEWER_HASH_PROBE to inject a one-line app-code change
 * into the entry module; vendor-* chunks and pdfjs/ must keep their hashes (§12.3).
 */
function hashProbe(): Plugin | null {
  const probe = process.env.PDF_REVIEWER_HASH_PROBE;
  if (!probe) return null;
  return {
    name: "pdf-reviewer:hash-probe",
    enforce: "pre",
    transform(code, id) {
      if (!/[\\/]src[\\/]main\.tsx$/.test(id)) return null;
      return { code: `${code}\n(globalThis as Record<string, unknown>).__prHashProbe = ${JSON.stringify(probe)};\n`, map: null };
    },
  };
}

function htmlMeta(): Plugin {
  return {
    name: "pdf-reviewer:html-meta",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        const tags = [
          // Version lives only in index.html meta + release manifest, never in bundled code (§12.3).
          { tag: "meta", attrs: { name: "app-version", content: APP_VERSION }, injectTo: "head-prepend" as const },
        ];
        if (!ctx.server) {
          // Build id (content hash of the other files) is stamped in by releasePlugin after bundling.
          tags.push({ tag: "meta", attrs: { name: "app-build", content: BUILD_PLACEHOLDER }, injectTo: "head-prepend" as const });
          // Deploy time, stamped in with the build id (Settings ▸ Updates shows version · build · time).
          tags.push({ tag: "meta", attrs: { name: "app-released", content: RELEASED_PLACEHOLDER }, injectTo: "head-prepend" as const });
          // Git commit of the build (Help ▸ About). Not the build id: that one is a content hash.
          tags.push({ tag: "meta", attrs: { name: "app-commit", content: COMMIT_PLACEHOLDER }, injectTo: "head-prepend" as const });
          tags.unshift({
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content: CSP } as never,
            injectTo: "head-prepend" as const,
          });
        }
        return { html, tags };
      },
    },
  };
}

export default defineConfig({
  base: BASE_PATH,
  plugins: [
    copyPdfjs(),
    noticesPlugin(),
    htmlMeta(),
    manifestPlugin(BASE_PATH),
    preact(),
    hashProbe(),
    releasePlugin({ version: APP_VERSION, notesFile: resolve(here, "release-notes.json"), packages: APP_PACKAGES }),
  ],
  define: {
    __PDFJS_VERSION__: JSON.stringify(PDFJS_VERSION),
    __APP_PACKAGES__: JSON.stringify(APP_PACKAGES),
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: "assets/app-core.[hash].js",
        chunkFileNames: "assets/[name].[hash].js",
        assetFileNames: "assets/[name].[hash][extname]",
        // Deterministic vendor chunks that never import app code, so an app-only change keeps their
        // hashes (and their cached blobs) stable across releases (§12.3).
        codeSplitting: {
          groups: [
            // Pretty editor (§8.1): only reachable through a dynamic import, so it loads lazily; the release
            // manifest still precaches it for offline use (§12.3).
            {
              name: "vendor-codemirror",
              test: /node_modules[\\/](@codemirror|@lezer|@marijn|style-mod|w3c-keyname|crelt)[\\/]/,
              priority: 3,
            },
            { name: "vendor-preact", test: /node_modules[\\/](preact|@preact[\\/]signals(-core)?)[\\/]/, priority: 2 },
            // The Claude SDK is left out: only the AI dialogs import it (dynamically), so it becomes a lazy chunk of
            // its own. (A group would also pull in the shared preload helper and make the entry import it eagerly.)
            {
              name: "vendor",
              test: /node_modules[\\/](?!(@anthropic-ai|@opentelemetry|@babel[\\/]runtime|@stablelib|fast-sha256|json-schema-to-ts|standardwebhooks|ts-algebra)[\\/])/,
              priority: 1,
            },
          ],
        },
      },
    },
  },
});
