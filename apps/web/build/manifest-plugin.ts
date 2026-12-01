import type { Plugin } from "vite";

/** Web app manifest template (spec §12.1), generated from BASE_PATH at build time. */
export function buildManifest(base: string): Record<string, unknown> {
  const b = base.endsWith("/") ? base : `${base}/`;
  return {
    id: b,
    name: "PDF Reviewer",
    short_name: "PDF Reviewer",
    start_url: b,
    scope: b,
    // Desktop Chromium: the menubar doubles as the title bar (menu.css "Window Controls Overlay"); the user can
    // fold it back to a native title bar from the chevron, which falls back to "standalone".
    display_override: ["window-controls-overlay"],
    display: "standalone",
    background_color: "#2e333a",
    theme_color: "#262a30", // Professional menubar colour (theme.ts keeps the live value in step)
    launch_handler: { client_mode: "navigate-new" },
    file_handlers: [{ action: b, accept: { "application/pdf": [".pdf"] } }],
    icons: [
      { src: `${b}icons/192.png`, sizes: "192x192", type: "image/png" },
      { src: `${b}icons/512.png`, sizes: "512x512", type: "image/png" },
      { src: `${b}icons/512-maskable.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

/** Emits manifest.webmanifest and links it (plus favicon / iOS meta) from index.html in production builds. */
export function manifestPlugin(base: string): Plugin {
  const b = base.endsWith("/") ? base : `${base}/`;
  return {
    name: "pdf-reviewer:manifest",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "manifest.webmanifest",
        source: JSON.stringify(buildManifest(b), null, 2) + "\n",
      });
    },
    transformIndexHtml() {
      return [
        { tag: "link", attrs: { rel: "manifest", href: `${b}manifest.webmanifest` }, injectTo: "head" },
        { tag: "link", attrs: { rel: "icon", type: "image/png", sizes: "64x64", href: `${b}icons/favicon-64.png` }, injectTo: "head" },
        { tag: "link", attrs: { rel: "icon", type: "image/svg+xml", href: `${b}icons/favicon.svg` }, injectTo: "head" },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: `${b}icons/apple-touch-icon.png` }, injectTo: "head" },
        { tag: "meta", attrs: { name: "mobile-web-app-capable", content: "yes" }, injectTo: "head" },
        { tag: "meta", attrs: { name: "apple-mobile-web-app-capable", content: "yes" }, injectTo: "head" },
        { tag: "meta", attrs: { name: "apple-mobile-web-app-title", content: "PDF Reviewer" }, injectTo: "head" },
        // "black" (opaque), not "black-translucent": with the page running under a translucent status bar, iOS 26/27
        // Home Screen apps draw a frosted band over the top of the page (WebKit bug 301994) that no CSS can cover.
        // iOS reads this at install time: an installed app picks up a change only after it is removed and re-added.
        { tag: "meta", attrs: { name: "apple-mobile-web-app-status-bar-style", content: "black" }, injectTo: "head" },
      ];
    },
  };
}
