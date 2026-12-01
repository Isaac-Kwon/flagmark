// The PDF Reviewer logo, as plain data shared by the in-app mark (BrandMark.tsx) and the PNG/SVG app icons
// (scripts/generate-icons.mjs imports this file directly, so keep it free of imports and TS-only syntax
// beyond type annotations). Geometry is on a 64×64 tile: a page with a folded corner carrying a quote mark.

export const BRAND_VIEWBOX = 64;
export const BRAND_TILE_RADIUS = 14;

/** App-icon colours (the in-app mark takes the tile and quote colour from the current accent instead). */
export const BRAND_COLORS = { tile: "#2563eb", page: "#ffffff", fold: "#bfd2fb", line: "#c5cedd", quote: "#2563eb" };

/** Page outline with the top-right corner cut for the fold. */
export const BRAND_PAGE =
  "M19 8h18l12 12v33a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3z";
/** The folded-over corner. */
export const BRAND_FOLD = "M37 8v9a3 3 0 0 0 3 3h9z";
/** Two text lines at the top of the page. */
export const BRAND_LINES = "M22 17.5h9a2 2 0 0 1 0 4h-9a2 2 0 0 1 0-4z M22 26h21a2 2 0 0 1 0 4H22a2 2 0 0 1 0-4z";
/** A bold closing quote (”): two filled commas. */
const comma = (x: number, y: number, r = 4.2) => {
  const f = (n: number) => +(n * r / 4.6).toFixed(2);
  return `M${x} ${y}a${r} ${r} 0 0 1 ${r} ${r}c0 ${f(4.4)}-${f(2.4)} ${f(8)}-${f(6.6)} ${f(9.6)}l-${f(1.1)}-${f(2)}` +
    `c${f(2.2)}-${f(1)} ${f(3.5)}-${f(2.6)} ${f(3.8)}-${f(4.6)}a${r} ${r} 0 1 1-${f(0.7)}-${f(7.6)}z`;
};
export const BRAND_QUOTE = `${comma(26.5, 35.5)} ${comma(37, 35.5)}`;
