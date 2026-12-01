// Generates the app icons (PNG + SVG favicon) from the logo geometry in apps/web/src/app/brand.ts.
// Renders with Playwright's Chromium (already a dev dependency for E2E), so the PNGs match the in-app mark.
// Usage: node scripts/generate-icons.mjs [--preview <out.png>]   (outputs are committed)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {
  BRAND_COLORS as C, BRAND_FOLD, BRAND_LINES, BRAND_PAGE, BRAND_QUOTE, BRAND_TILE_RADIUS, BRAND_VIEWBOX as V,
} from "../apps/web/src/app/brand.ts";

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/web/public/icons");
mkdirSync(outDir, { recursive: true });

/** `rounded`: transparent corners (else full-bleed tile). `scale`: glyph size (maskable safe zone). */
function svg({ rounded, scale }) {
  const k = (1 - scale) * (V / 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${V} ${V}">` +
    `<rect width="${V}" height="${V}" rx="${rounded ? BRAND_TILE_RADIUS : 0}" fill="${C.tile}"/>` +
    `<g transform="translate(${k} ${k}) scale(${scale})">` +
    `<path d="${BRAND_PAGE}" fill="${C.page}"/><path d="${BRAND_FOLD}" fill="${C.fold}"/>` +
    `<path d="${BRAND_LINES}" fill="${C.line}"/><path d="${BRAND_QUOTE}" fill="${C.quote}"/>` +
    `</g></svg>`;
}

const outputs = [
  ["192.png", 192, { rounded: true, scale: 1 }],
  ["512.png", 512, { rounded: true, scale: 1 }],
  ["512-maskable.png", 512, { rounded: false, scale: 0.8 }], // full bleed, glyph inside the 80% safe zone
  ["apple-touch-icon.png", 180, { rounded: false, scale: 1 }], // iOS rounds corners itself
  ["favicon-64.png", 64, { rounded: true, scale: 1 }],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const render = async (markup, w, h) => {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${markup}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
};

const previewAt = process.argv.indexOf("--preview");
if (previewAt > 0) {
  // Contact sheet: the icon at several sizes on light and dark backgrounds.
  const sizes = [16, 18, 22, 32, 44, 64, 180];
  const row = (bg) => `<div style="display:flex;gap:16px;align-items:center;padding:16px;background:${bg}">` +
    sizes.map((s) => `<div style="width:${s}px;height:${s}px">${svg({ rounded: true, scale: 1 }).replace("<svg ", `<svg width="${s}" height="${s}" `)}</div>`).join("") +
    `<div style="width:180px;height:180px;border-radius:40px;overflow:hidden">${svg({ rounded: false, scale: 0.8 }).replace("<svg ", '<svg width="180" height="180" ')}</div></div>`;
  writeFileSync(process.argv[previewAt + 1], await render(row("#f3f4f6") + row("#262a30"), 760, 424));
} else {
  for (const [name, size, opts] of outputs) {
    writeFileSync(resolve(outDir, name), await render(svg(opts).replace("<svg ", `<svg width="${size}" height="${size}" `), size, size));
  }
  writeFileSync(resolve(outDir, "favicon.svg"), svg({ rounded: true, scale: 1 }) + "\n");
  console.log("icons written to", outDir);
}
await browser.close();
