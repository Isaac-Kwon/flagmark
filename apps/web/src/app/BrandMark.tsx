// The in-app logo: the same page-with-quote drawing as the app icons (brand.ts), on a tile in the current
// accent colour so it follows the user's accent choice. Decorative; callers keep the visible "PDF Reviewer" text.
import { BRAND_FOLD, BRAND_LINES, BRAND_PAGE, BRAND_QUOTE, BRAND_TILE_RADIUS, BRAND_VIEWBOX } from "./brand";

export function BrandMark({ large = false }: { large?: boolean }) {
  return (
    <svg
      class={large ? "brand-mark brand-mark--lg" : "brand-mark"}
      viewBox={`0 0 ${BRAND_VIEWBOX} ${BRAND_VIEWBOX}`}
      aria-hidden="true"
      focusable="false"
    >
      <rect width={BRAND_VIEWBOX} height={BRAND_VIEWBOX} rx={BRAND_TILE_RADIUS} class="brand-mark-tile" />
      <path d={BRAND_PAGE} fill="#ffffff" />
      <path d={BRAND_FOLD} class="brand-mark-fold" />
      <path d={BRAND_LINES} fill="#c5cedd" />
      <path d={BRAND_QUOTE} class="brand-mark-quote" />
    </svg>
  );
}
