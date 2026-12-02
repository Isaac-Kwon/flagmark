/// <reference types="vite/client" />
declare const __PDFJS_VERSION__: string;
/** npm packages this web release ships, "name@version" (scripts/package-inventory.mjs via vite.config.ts). */
declare const __APP_PACKAGES__: string[];

/** Open-source components shipped with the app (build/notices-plugin.ts, from scripts/third-party-notices.mjs). */
declare module "virtual:oss-list" {
  const list: { name: string; version: string; license: string }[];
  export default list;
}
