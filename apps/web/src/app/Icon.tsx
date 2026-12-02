// Inline SVG icon set (docs/DESIGN.md "Icons"): no icon font, no external requests, no innerHTML.
// 24×24 grid, stroked with currentColor; size and stroke width come from tokens (.icon in ui.css).
// To add an icon: append a name + path list below (stroke-only paths, round caps/joins, 2 px from the edge).
import type { JSX } from "preact";

const FILE = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5";
const BOX = "M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4";

const PATHS = {
  "sidebar": "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 4v16 M5.5 8h1 M5.5 11h1",
  "list": "M8 6h13 M8 12h13 M8 18h13 M3.5 6h.01 M3.5 12h.01 M3.5 18h.01",
  "list-ordered": "M10 6h11 M10 12h11 M10 18h11 M4 4.5h1v4 M4 8.5h2 M6 19.5H4c0-1 2-1.6 2-2.8 0-.7-.5-1.2-1-1.2s-.9.3-1 .8",
  "list-checks": "M3 7l2 2 4-4 M3 17l2 2 4-4 M13 6h8 M13 12h8 M13 18h8",
  "bold": "M7 5h6a3.5 3.5 0 0 1 0 7H7z M7 12h7a3.5 3.5 0 0 1 0 7H7z",
  "italic": "M10 5h8 M6 19h8 M14 5l-4 14",
  "strikethrough": "M4 12h16 M16.5 7.5C15.8 6 14.2 5 12 5c-2.5 0-4.5 1.3-4.5 3.3 0 1.4.8 2.3 2.2 2.9 M7.5 16.5c.7 1.5 2.3 2.5 4.6 2.5 2.6 0 4.4-1.3 4.4-3.3 0-.6-.1-1.1-.4-1.5",
  "code": "M8.5 7l-5 5 5 5 M15.5 7l5 5-5 5",
  "heading": "M6 5v14 M18 5v14 M6 12h12",
  "plus": "M12 5v14 M5 12h14",
  "minus": "M5 12h14",
  "search": "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M20 20l-4.2-4.2",
  "chevron-up": "M6 15l6-6 6 6",
  "chevron-down": "M6 9l6 6 6-6",
  "chevron-left": "M15 6l-6 6 6 6",
  "chevron-right": "M9 6l6 6-6 6",
  "chevrons-left": "M11 7l-5 5 5 5 M18 7l-5 5 5 5",
  "chevrons-right": "M6 7l5 5-5 5 M13 7l5 5-5 5",
  "hash": "M5 9h15 M4 15h15 M10 3L8 21 M16 3l-2 18",
  "scan": "M4 8V6a2 2 0 0 1 2-2h2 M16 4h2a2 2 0 0 1 2 2v2 M20 16v2a2 2 0 0 1-2 2h-2 M8 20H6a2 2 0 0 1-2-2v-2 M9 9h6v6H9z",
  "quote": "M5 7h4v4c0 3-1.3 5-4 6 M5 11h4 M14 7h4v4c0 3-1.3 5-4 6 M14 11h4",
  "refresh": "M20 11a8 8 0 0 0-14.6-4.4L4 8 M4 4v4h4 M4 13a8 8 0 0 0 14.6 4.4L20 16 M20 20v-4h-4",
  "download": "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  "upload": "M12 16V5 M7 10l5-5 5 5 M5 20h14",
  "copy": "M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2",
  "file": FILE,
  "file-text": `${FILE} M9 13h6 M9 17h6 M9 9h1`,
  "file-up": `${FILE} M12 18v-6 M9.5 14.5L12 12l2.5 2.5`,
  "file-minus": `${FILE} M9.5 15h5`,
  "trash": "M4 7h16 M10 11v6 M14 11v6 M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12 M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
  "pop-out": `M14 4h6v6 M20 4l-8 8 ${BOX}`,
  "pop-in": `M20 4l-8 8 M12 7v5h5 ${BOX}`,
  "sun": "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4",
  "moon": "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  "monitor": "M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8 20h8 M12 16v4",
  "sliders": "M4 6h9 M17 6h3 M4 12h3 M11 12h9 M4 18h11 M19 18h1 M15 4v4 M9 10v4 M17 16v4",
  "info": "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v5 M12 8h.01",
  "keyboard": "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M6 10h.01 M10 10h.01 M14 10h.01 M18 10h.01 M8 14h8",
  "x": "M6 6l12 12 M18 6L6 18",
  "lock": "M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z M8 11V8a4 4 0 0 1 8 0v3",
  "shield": "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z M9 12l2 2 4-4",
  "alert": "M10.3 4.2L2.6 17.5a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z M12 9v4 M12 17h.01",
  "locate": "M12 2v3 M12 19v3 M2 12h3 M19 12h3 M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12z M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z",
  "eye": "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z",
  "type": "M5 7V5h14v2 M12 5v14 M9 19h6",
  "note": "M15 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11z M14 21v-4a1 1 0 0 1 1-1h5 M8 8h8 M8 12h5",
  "check": "M5 12l5 5 9-10",
  "menu": "M4 6h16 M4 12h16 M4 18h16",
  "more": "M5 11.2a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z M12 11.2a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z M19 11.2a.8.8 0 1 0 0 1.6a.8.8 0 1 0 0-1.6z",
  "palette": "M12 3a9 9 0 0 0 0 18c1.1 0 1.7-.8 1.7-1.7 0-.5-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.8-1.7 1.7-1.7H17a4 4 0 0 0 4-4c0-4.4-4-8.4-9-8.4z M7.5 11.5h.01 M10 7.5h.01 M14.5 7.5h.01",
  "arrow-right": "M5 12h14 M13 6l6 6-6 6",
  "mail": "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M2.5 7.5L12 13l9.5-5.5",
  "columns": "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M12 4v16",
  "panel-right": "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M15 4v16",
  "panel-bottom": "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M3 15h18",
  "panel-top": "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M3 10h18",
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export interface IconProps {
  name: IconName;
  /** sm = 14px, md = 16px (default), lg = 20px — from the --icon-* tokens. */
  size?: "sm" | "md" | "lg";
  class?: string;
}

/** Decorative by default (aria-hidden): the accessible name belongs to the surrounding control. */
export function Icon({ name, size = "md", class: cls }: IconProps): JSX.Element {
  return (
    <svg
      class={`icon icon--${size}${cls ? ` ${cls}` : ""}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
