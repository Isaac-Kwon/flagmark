# PDF Reviewer design system

English first; [한국어 요약](#한국어-요약) below. Spec context: docs/INITIAL_PROMPT.md §1 (accessibility, theme),
§2.1 (layout), §2.3 (mobile), §7.2 (no external fonts/CDN, no innerHTML).

Direction: a **professional work tool (the "Professional" UI style)** that stays open all day. Dark gray chrome bars with icon buttons,
calm neutral surfaces, one accent colour, a mid-gray canvas behind white PDF pages, dense but legible.

## 1. Principles

1. **Chrome is dark, content is calm.** Every pane header is a dark toolbar (`.tb`). Content areas (notes,
   cards, dialogs) are neutral surfaces. The PDF sits on a mid-gray canvas (`--canvas-bg`), like a LaTeX editor's preview.
2. **One accent.** The accent marks the primary action of an area (Copy, Got it, Close in a dialog), the selected /
   pressed state, focus, and the note dots. Everything else is gray. Never introduce a second brand colour.
3. **Icons in toolbars, text where clearer.** Toolbar buttons are icon-only with a tooltip and an accessible name.
   Use visible text for actions whose icon is ambiguous or that tests/users look for by name (Full view, Import,
   Save, Copy, Pretty, Mono, Attach).
4. **Density on a 4 px grid.** Controls are 28 px (24 px small, 32 px large fields, 36 px on touch). Toolbars are
   40 px. Spacing uses `--space-*` (4, 8, 12, 16 …).
5. **Borders, not shadows.** Separate regions with 1 px `--border`. Shadows only for floating things (toasts,
   popovers, the Quote button, dialogs, pages on the canvas).
6. **Accessible by construction.** Text ≥ 4.5:1, focus rings and field outlines ≥ 3:1 in every theme × accent
   (checked by `scripts/check-contrast.mjs`). Visible focus everywhere; the notes editor uses a quiet 3 px accent bar
   on its left edge instead of a full frame. All sizes scale with the font-size setting (`--font-scale`).
7. **The PDF is never recoloured.** Themes change only the chrome around the pages.

## 2. Files and load order

| File | Role |
| --- | --- |
| `apps/web/src/app/tokens.css` | All tokens: primitives, accent presets, semantic roles for light / dark / high contrast, legacy aliases. Imported first. |
| `apps/web/src/app/ui.css` | Base element styles + shared patterns: `.icon`, `.btn*`, `.tb*`, `.field`, `.card*`, `.badge*`, `.banner*`, `.seg`, `.swatch`, `kbd`, `.sr-only`. |
| `apps/web/src/app/theme.ts` | Appearance boot: applies `data-theme`, `data-accent`, `data-contrast`, `--font-scale` to `<html>` before the first render; keeps `<meta name="theme-color">` in step. |
| `apps/web/src/app/Icon.tsx` | Inline SVG icon set (`<Icon name size />`). |
| `apps/web/src/app/IconButton.tsx` | `<IconButton icon label … />`. |
| `apps/web/src/app/ThemeToggle.tsx` | Toolbar quick toggle (system → light → dark). |
| `apps/web/src/app/app.css` | Shell: split grid, resizer, empty panes, toast, offline badge, mobile layouts. |
| feature CSS (`pdf/pdf.css`, `notes/notes.css`, `settings/settings.css` …) | Feature layout; only semantic tokens. |

`main.tsx` imports `tokens.css`, `ui.css`, then `app/theme`, then the app. Feature stylesheets load after `ui.css`
and may refine its patterns.

## 3. Theme and accent

- **Settings** (`settings/schema.ts`, stored in `localStorage["pdf-reviewer:settings"]`, merge-safe):
  `theme: "system" | "light" | "dark"` (default `system`) and
  `accent: "blue" | "green" | "purple" | "orange" | "rose" | "gray"` (default `blue`). Unknown values fall back to
  the defaults; older settings JSON without the fields keeps working (`test/settings.test.ts`).
- **Attributes** on `<html>`: `data-theme="system|light|dark"`, `data-accent="<name>"`, and the independent
  `data-contrast="high"` toggle. They switch tokens without a reload. Other tabs follow via the `storage` event.
- **No flash**: `app/theme.ts` is the first app module (`main.tsx`); it reads the settings store synchronously and
  sets the attributes before `render()`. The static skeleton in `index.html` is painted before any JS (CSP forbids
  inline scripts), so it follows `prefers-color-scheme` through the media-query block in `tokens.css`.
- **CSS cascade** in `tokens.css`: light roles on `:root` → high-contrast light `[data-contrast="high"]` →
  dark `[data-theme="dark"]` and `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` →
  high-contrast dark (same two forms). The duplicated dark blocks must stay identical; `test/tokens.test.ts` fails
  if they drift, if HC dark misses a colour HC light sets, or if an accent preset lacks a shade.
- **Accent presets** define four primitives: `--accent-solid` (fills under white text, ≥ 4.5:1),
  `--accent-solid-hover`, `--accent-on-light` and `--accent-on-dark` (accent as text / icon / focus on light or dark
  surfaces). Semantic `--accent`, `--accent-text`, `--focus`, `--accent-soft*` derive from them. **High contrast
  ignores the preset** and uses its own fixed accent (the Settings dialog says so).
- **UI**: Settings dialog → Theme (segmented radio group, `data-testid="set-theme-<mode>"`) and Accent colour
  (swatches, `set-accent-<name>`). Menubar View ▸ Theme (radio items). Toolbar quick toggle `data-testid="theme-toggle"`: in the
  PDF toolbar, and the Notes header when this window has no PDF pane (detached notes). Its tooltip / name is
  "Theme: {mode} (switch to {next})".
- **Chrome colour**: `theme.ts` copies `--toolbar-bg` into `<meta name="theme-color">`; the manifest uses
  `#2e333a` (light toolbar).
- **Tests**: `e2e/theme.spec.ts` (switching updates `data-theme` / `data-accent`, persists across reload, toggle
  cycles, high contrast layers on top); `scripts/check-contrast.mjs` (needs `npm run preview`).

## 4. Tokens

Use semantic tokens only. Primitive scales (`--gray-0 … --gray-950`, `--red-*`, `--amber-*`, `--green-*`) exist to
define the roles.

### Colour roles

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | gray-100 | gray-950 | Page behind panes |
| `--surface` | white | gray-900 | Notes editor, cards, inputs |
| `--surface-2` | gray-50 | gray-850 | Footer bar, outline panel, drop zone |
| `--surface-3` | gray-100 | gray-800 | Hover fill of bordered buttons |
| `--surface-raised` | white | gray-850 | Dialogs, popovers, floating chips |
| `--border` / `--border-strong` | gray-200 / gray-300 | gray-750 / gray-700 | Dividers / button outlines |
| `--border-control` | gray-500 | gray-500 | Text-field outlines (≥ 3:1) |
| `--text` / `--text-muted` / `--text-subtle` | gray-900 / 600 / 500 | gray-100 / 400 / 500 | Body / secondary / placeholder only |
| `--hover` / `--active` | 6 % / 10 % black | 6 % / 11 % white | Ghost button states |
| `--toolbar-bg` / `--toolbar-fg` / `--toolbar-fg-muted` | gray-800 / 100 / 400 | gray-950 / 100 / 400 | Dark chrome bars |
| `--toolbar-hover` / `--toolbar-active` / `--toolbar-sep` | white 9 % / 16 % / 14 % | same | Toolbar button states, separators |
| `--toolbar-field-bg` / `--toolbar-field-border` | gray-900 / #7d8591 | gray-900 / #666d78 | Inputs and selects in a toolbar |
| `--accent` / `--accent-hover` / `--accent-fg` | preset solid / hover / white | same | Primary buttons, Quote button, note dot |
| `--accent-text` | preset on-light | preset on-dark | Accent as text/icon; inside `.tb` always on-dark |
| `--accent-soft` / `--accent-soft-strong` | accent 10 % / 18 % on surface | 20 % / 32 % | Info banner, pressed toggle |
| `--accent-toolbar` | accent on toolbar | same | Pressed state inside `.tb` |
| `--focus` | preset on-light | preset on-dark | Focus ring (`--focus-w` 2 px, 3 px in HC) |
| `--selection` | accent 24 % | on-dark 30 % | `::selection` |
| `--danger` / `--danger-text` / `--danger-soft` | red-600 / red-700 / tint | red-600 / red-400 / tint | Destructive |
| `--warn` / `--warn-text` / `--warn-soft` | amber-500 / amber-800 / tint | amber-500 / amber-300 / tint | Warnings, unsaved state |
| `--success-text` | green-700 | green-400 | Privacy shield, ready-offline dot |
| `--canvas-bg` | #959ca7 | #34383f | Behind PDF pages and the empty PDF pane |
| `--page-edge` / `--page-shadow` | — | — | PDF page outline and shadow |
| `--quote-card-bg` / `--quote-card-border` / `--quote-card-bar` | accent 5 % / border / accent | accent 9 % | Pretty-mode quote cards |
| `--note-dot` / `--line-num` | accent / #c2410c | same | Page markers on the (white) PDF page |
| `--toast-bg` / `--toast-fg` / `--toast-error-bg` | gray-900 / gray-50 / red-700 | gray-100 / gray-900 | Status toast |
| `--backdrop` | 50 % | 60 % | Dialog backdrop |

Legacy aliases (`--fg`, `--muted`, `--pane-bg`) map to `--text`, `--text-muted`, `--surface`; don't use them in new code.

### Scales

| Group | Tokens |
| --- | --- |
| Font size (× `--font-scale`) | `--fs-2xs` 10, `--fs-xs` 11, `--fs-sm` 12, `--fs-md` 13 (UI base), `--fs-base` 14 (card/dialog body), `--fs-lg` 15, `--fs-xl` 18, `--fs-2xl` 22 |
| Weight / line height | `--fw-regular` 400, `--fw-medium` 500, `--fw-semibold` 600, `--fw-bold` 700; `--lh-tight` 1.25, `--lh-normal` 1.5 |
| Fonts | `--font-ui` (Pretendard, bundled), `--font-mono` |
| Spacing | `--space-0` 2, `-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40 |
| Radius | `--radius-sm` 4, `-md` 6, `-lg` 8, `-xl` 12, `-full` |
| Sizes | `--control-h-sm` 24, `--control-h` 28, `--control-h-lg` 32, `--control-h-touch` 36, `--target-touch` 44, `--toolbar-h` 40, `--icon-sm` 14, `--icon-md` 16, `--icon-lg` 20, `--icon-stroke` 1.75, `--border-w`, `--focus-w` |
| Layers | `--z-page-marks` 6, `--z-area` 8, `--z-quote` 15, `--z-pdf-overlay` 20, `--z-sheet` 500, `--z-sheet-popover` 600, `--z-badge` 900, `--z-toast` 1000, `--z-dialog` 2000 |
| Shadows | `--shadow-sm` (cards), `--shadow-md` (floating chips, toasts, Quote), `--shadow-lg` (dialogs) |
| Motion | `--dur-fast` 120 ms, `--dur-med` 180 ms, `--ease`; always add a `prefers-reduced-motion` fallback |

## 5. Icons

- `apps/web/src/app/Icon.tsx`: hand-drawn stroke icons on a 24 × 24 grid (no dependency, no icon font, no network,
  no innerHTML). `<Icon name="search" size="sm|md|lg" />`. Colour is `currentColor`; size and stroke come from tokens.
- Icons are decorative (`aria-hidden`); the accessible name belongs to the control.
- Current set: sidebar, plus, minus, search, chevron-up/down/left/right, chevrons-left/right, hash, scan, quote,
  refresh, download, upload, copy, file, file-text, file-up, file-minus, trash, pop-out, pop-in, sun, moon, monitor,
  sliders (settings), info, keyboard, x, lock, shield, alert, locate, eye, type, note, check, palette.
- Adding one: add a path string to `PATHS` (stroke only, round caps and joins, keep 2 px from the edge, dots as
  `M x yh.01`). Check it at 14 px and 16 px in both themes.

## 6. Component patterns

**IconButton** (`app/IconButton.tsx`): `<IconButton icon="plus" label={t("pdf.zoom.in", "Zoom in")} onClick=… />`.
`label` is the aria-label and default tooltip; pass `title` to add a shortcut hint ("Next match (Enter)"). With
`text`, the visible text becomes the name. `variant`: `ghost` (default), `plain` (bordered), `primary`, `danger`;
`size="sm"` for 24 px. Extra classes (`class="detach-btn"`) and `data-testid` pass through.

**Buttons** (`.btn`): bordered secondary; `.btn--primary` (one per area), `.btn--ghost`, `.btn--danger`,
`.btn--icon`, `.btn--sm`, `.btn--toggle[aria-pressed]`. Inside `.tb` every button becomes a toolbar button
(transparent, light text, pressed = `--accent-toolbar` with an inset accent line).

**Toolbar** (`.tb`): dark bar, `min-height: var(--toolbar-h)`, wraps on narrow widths. Group related controls in
`.tb-group`, separate groups with `<span class="tb-sep" aria-hidden="true" />`, push trailing controls with
`.tb-spacer` or `margin-left: auto`. Fields use `.tb-field`; a search field is
`<span class="tb-search"><Icon name="search" size="sm" /><input class="tb-field" /></span>`. Secondary text: `.tb-muted`.
Give the bar `role="toolbar"` and an `aria-label`.

**Footer action bar** (`.notes-foot`): light `--surface-2` bar; ghost buttons for secondary actions, a bordered
button, then one primary (Copy); app-level icon buttons after a `.notes-foot-sep`.

**Card** (`.card`, `.card-head`, `.card-title`, `.card-body`, `.card-foot`): surface, 1 px border, `--radius-lg`,
`--shadow-sm`. Used for the open card, onboarding card and recent documents.

**Dialog** (`notes/dialog.tsx` + `.dlg*` in notes.css): `--surface-raised`, `--radius-xl`, `--shadow-lg`, title
`--fs-xl` semibold, actions right-aligned with the primary last. Keep focus trap/Escape behaviour.

**Banner** (`.banner`, `.banner--warn`): full-width strip under a header with a leading icon; `<button class="banner">`
when actionable. Info = `--accent-soft`, warning = `--warn-soft`.

**Badge** (`.badge`, `--accent`, `--warn`, `--danger`): 20 px pill, `--fs-xs` semibold.

**Segmented control / swatches** (`.seg` + `.seg-opt` with a radio input; `.swatch[data-swatch]` with a radio input
and `.swatch-dot`): real radio inputs keep keyboard and screen-reader behaviour.

**Toast** (`.status`): bottom-centre, `--toast-bg`, `--shadow-md`; error uses `--toast-error-bg`.

**Floating chip** (`.prNote`, `.offline-badge`): pill on `--surface-raised` with `--shadow-md` / `--shadow-sm`.

**Empty state**: the empty PDF pane keeps the dark bar (only a "PDF" label: brand and app actions live in the
menubar) over the canvas with the open card, onboarding card and recent list; the empty Notes pane shows a quiet icon + hint. `index.html` paints the same bars
before JS runs, so nothing jumps.

**Menubar** (`menu/MenuBar.tsx` + `menu/menu.css`, registry `menu/registry.ts`): full-width bar at the very top of
every window (split, single / detached pane, empty state), brand on the left, then the top-level menus (File, Edit,
View, Go, Help, plus menus that tools register). Dropdowns are floating menus with right-aligned shortcut hints,
separators, check / radio marks and submenus. iPhone: one ☰ button that opens the same registry as a list sheet.
`menu.css` uses **only** the tokens below (plus the global type / spacing / motion scales); they are defined in ONE
delimited block at the end of `tokens.css` ("Menubar + menus") and derive from the semantic roles, so they follow
light / dark / high contrast automatically. UI style themes (`app/styles/*.css`; Professional is the base, Fancy and Minimal override it) override them. Ids: `professional` (default), `fancy`, `minimal`; stored `overleaf` / `macos` / `notion` migrate to them.

- **Registry** (`menu/registry.ts`): `registerCommand({ id, label, shortcut, run, enabled, checked, kind, visible, badge })`
  where the feature lives (`notes/menu.ts`, `pdf/menu.ts`, `menu/appCommands.ts`), then
  `registerMenuItems(menuId, ["cmd.id", "-", { submenu: "view.theme", label }], { group, order })`. A submenu is just
  another menu id; dynamic lists pass a function returning inline items. New tools add a top-level menu with
  `registerMenu({ id, label, order })` (between Go 40 and Help 90). Shortcut specs (`menu/shortcuts.ts`, "Mod+S") are
  display only and shared with the shortcut table; the key handling stays with the feature.
- **Keys**: F10, or Alt pressed and released alone (not on macOS), focuses the bar; ←/→ menus, ↓/↑ items,
  Home/End, type-ahead, Enter/Space, → / ← submenus, Esc closes and returns focus, Tab leaves. Alt combinations
  (Alt+G/Q/A/U, Alt+PageUp/Down) never activate it.
- **Updates**: checks run at start, hourly while the window is visible, and on focus (6 h). A known update shows
  the `.menubar-update` button ("Update" / "Updating n%" / "Reload to update", download icon, tinted with
  `--menubar-dot`) at the right end of the menubar (also the iPhone ☰ bar); it is outside the role=menubar widget
  and opens the update modal like Alt+U. Settings ▸ Updates (`settings/UpdatesSection.tsx`) shows
  version · build · deploy time, the check and its result; a known update also adds `--menubar-dot` to Help,
  File ▸ Settings…, Help ▸ Check for updates… and the Notes footer gear (`.has-update-dot`).

| Token | Default | Use |
| --- | --- | --- |
| `--menubar-h` | 30px | Height of the menubar |
| `--menubar-bg` / `--menubar-fg` / `--menubar-fg-muted` | toolbar-bg darkened 18 % / `--toolbar-fg` / `--toolbar-fg-muted` | Bar background, menu titles, brand text / secondary text |
| `--menubar-hover-bg` / `--menubar-active-bg` | `--toolbar-hover` / `--toolbar-active` | Title under the pointer / title whose menu is open |
| `--menubar-border` | `--toolbar-border` | Bottom edge of the bar |
| `--menubar-focus` | `--menubar-fg` | Keyboard focus ring of a menu title |
| `--menubar-dot` | `--warn` | Attention dot (an update is known) on Help and on Settings… / Check for updates…; tint of the menubar "Update" button |
| `--menu-bg` / `--menu-fg` / `--menu-fg-muted` | `--surface-raised` / `--text` / `--text-muted` | Dropdown surface, item text, shortcut hints and disabled items |
| `--menu-border` / `--menu-shadow` / `--menu-radius` | `--border-strong` / `--shadow-md` / `--radius-md` | Dropdown outline, elevation, corner radius |
| `--menu-hover-bg` / `--menu-hover-fg` | `--accent` / `--accent-fg` | Highlighted (hovered or keyboard-focused) item |
| `--menu-sep` | `--border` | Separator lines between groups |
| `--z-menu` | 1500 | Layer of open menus (above toasts, below dialogs) |

### Full view (dialog, split, window)

`notes/FullView.tsx` + `notes/fullView.css`: the whole review exactly as copy/save outputs it, **read-only**, in three
places — the modal (File ▸ Full view, Notes footer), the **split** half beside the per-page editor in a Notes-only
window (detached Notes, or main while the PDF is detached), and the **full-view window** (`?view=full`, View ▸ Full
view in a new window; no menubar, its commands sit in its bar).

- **Bar**: dark `.tb` in the split / window (title "Full view", file name and `12p / 40` in the window, the
  Markdown | Formatted `.mode-switch`, locate = scroll to the current page, `btn--toggle` Follow, × hides the split);
  a light `.fv-bar--light` row in the modal (same switch, "Current page", pop-out to the window). The icon-only
  Follow / file name collapse under 460 px (container query `fvpane`).
- **Markdown**: `.fv-raw` with one `.fv-sec` block per section (`.fv-text` `pre`, 13 px mono). The `[Np]` marker
  is accent text and clickable; a ghost "Go to page →" button sits top-right of each page block (shown on hover /
  focus and on the current page). Current page: 3 px `--accent` left bar on `--accent-soft`.
- **Formatted**: `.fv-cm`, a read-only CodeMirror view with the same live-preview look as the Formatted editor
  (`:is(.notes-cm, .fv-cm)` rules in `editor-cm/cm.css` and the style themes). `---` + `[Np]` become a heading row
  (`.cm-fv-page`: page chip, hairline, ghost "Go to page"); the current page's row gets the accent bar, a filled chip
  and an accent hairline (no body band: quote cards are block widgets). The review header line is muted and smaller.
- **Split**: `.notes-split` puts `.notes` and `.notes-split__full` half / half side by side with a
  `--border-strong` divider; below 820 px window width it stacks (editor on top). Toggle: the `columns` icon in the
  Notes header (`btn--toggle`), View ▸ Full view beside notes, Settings ▸ Editor (`notesFullViewSplit`).
- **Offline badge**: floating only over a PDF pane (bottom-right, 22 px from the edge / resizer); windows without a
  PDF pane render it inline in the Notes footer flow (`.offline-badge--inline`) so it never covers footer buttons.

## 7. Do / don't

- Do use semantic tokens; don't hard-code hex values (exceptions: the PDF-page markers, which sit on white paper).
- Do give every icon-only control `label` (aria-label) and a tooltip; don't rely on the icon alone.
- Do keep one primary button per area; don't colour secondary actions with the accent.
- Do use `--accent-text` (not `--accent`) for accent-coloured text, borders of selected items and links.
- Do test light, dark, high contrast light/dark and at least one non-blue accent; run `scripts/check-contrast.mjs`
  when you add a colour pair.
- Don't add shadows to static regions, gradients, or more than one radius per component.
- Don't recolour the PDF page or pdf.js layers; don't use innerHTML or external fonts/icons (§7.2).
- Don't change accessible names, `data-testid`s or the classes the e2e tests use (`textarea.notes-editor`,
  `.notes-page`, `.detach-btn`, `.offline-badge[data-state]`, `.cm-quote-card*`, `.msheet*`, `.prPageInput`,
  `[data-testid="fullview*"]`, `.fv-text`, `.cm-fv-page`, `fv-goto` …)
  without updating the specs.

## 8. Notes for Phase B (remaining screens)

Phase A restyled the shell, PDF toolbar / outline / find / zoom / page / Quote / area button / line numbers / note
dots, the Notes header / editor / footer / banners, the empty state (open card, recent list, onboarding), toasts, the
offline badge and detach buttons. The rest already runs on the tokens and works in every theme, but still needs a
design pass:

1. **Dialogs** (`notes/dialog.tsx`, `NotesDialogs.tsx`, `exporting.tsx`, `keyboardShortcuts.tsx`): add an icon close
   button in the title row, section spacing, consistent `.dlg-actions` (primary last), `kbd` table layout for the
   shortcuts dialog, full-view textarea toolbar.
2. **Settings** (`settings/SettingsDialog.tsx`, settings.css): group into sections (Appearance — theme + accent +
   font size + contrast; Editor; Storage; Help), two-column label/control rows on desktop, styled checkboxes /
   switches, selects using `.field`. Theme/accent controls exist already (keep their `data-testid`s).
3. **Rematch dialog** (`rematch/*`): status badges → `.badge` variants, list rows with hover, sticky action bar.
4. **Update modal** (`pwa/UpdateModal.tsx`, pwa.css): progress bar styling with tokens, layer cards, sizes table.
5. **About** (`about/About.tsx`): brand mark header (same as the menubar), links in `--accent-text`.
6. **Mobile sheet** (`mobile/MobileSheet.tsx`, mobile.css): replace the ◀ ▶ ▲ ▼ ⋯ glyphs with `IconButton`s, make
   the sheet header a compact toolbar, give the ⋯ menu text labels for Settings / About (they are icon-only in the
   footer), consider a dark sheet header to match `.tb`. Phone outline sheet (`.prOutline--sheet`).
7. **CodeMirror pretty mode** (`editor-cm/cm.css`): quote cards already use `--quote-card-*`; refine card header
   (page/line chip, badge as `.badge--warn`), heading sizes, code spans, placeholder; check the flash animation.
8. **Recall markers / highlights** (`recall/recall.css`): margin markers use `--accent`; the yellow highlight is fixed
   — check visibility on both canvases and consider a token (`--recall-hl`).
9. **iPad**: the PDF toolbar wraps to two rows in a 650 px pane on touch (36 px targets); consider an overflow menu
   for find / line numbers. Same for very large font scales (150 %).
10. **Password prompt / error overlay** in the PDF pane: restyled minimally (`.prPassword` card) — review copy and
    layout.

Screens to verify after each change: 1440 × 900 light + dark with `fixtures/ko-xelatex.pdf`, the empty state, high
contrast light/dark, iPad landscape (1180 × 820) and phone (390 × 844).

---

## 한국어 요약

방향: 하루 종일 켜 두는 **프로페셔널 스타일 작업 도구**. 어두운 회색 툴바와 아이콘 버튼, 차분한 중립 표면, 강조색 하나,
흰 PDF 페이지 뒤의 중간 회색 캔버스, 촘촘하지만 읽기 쉬운 밀도.

### 원칙
1. 크롬(툴바)은 어둡게, 내용은 차분하게. 모든 창 헤더는 어두운 툴바(`.tb`), PDF는 `--canvas-bg` 위.
2. 강조색은 하나: 영역의 주 동작(Copy 등), 선택/눌림 상태, 포커스, 노트 점에만 쓴다.
3. 툴바는 아이콘(툴팁 + 접근 가능한 이름), 의미가 모호하거나 이름으로 찾는 동작은 텍스트(Full view, Import, Save, Copy, Pretty, Mono, Attach).
4. 4 px 격자: 컨트롤 28 px(작게 24, 입력 32, 터치 36), 툴바 40 px, 간격은 `--space-*`.
5. 그림자 대신 1 px 테두리. 그림자는 떠 있는 요소(토스트, 팝오버, Quote 버튼, 대화상자, 페이지)에만.
6. 모든 테마 × 강조색에서 본문 4.5:1, 포커스 링/입력 테두리 3:1 이상(`scripts/check-contrast.mjs`). 노트 편집기는 전체 테두리 대신 왼쪽 3 px 강조 막대로 포커스 표시. 글자 크기 설정(`--font-scale`)에 맞춰 크기가 조절된다.
7. PDF 페이지는 다시 칠하지 않는다.

### 파일
`app/tokens.css`(모든 토큰, 가장 먼저 import), `app/ui.css`(기본 요소와 공용 패턴), `app/theme.ts`(첫 렌더 전에
`<html>`에 속성 적용), `app/Icon.tsx`, `app/IconButton.tsx`, `app/ThemeToggle.tsx`, `app/app.css`(셸 레이아웃).
기능별 CSS는 시맨틱 토큰만 사용한다.

### 테마와 강조색
- 설정 필드 `theme`(`system` 기본 | `light` | `dark`)와 `accent`(`blue` 기본 | `green` | `purple` | `orange` | `rose` | `gray`). 병합 안전 기본값, 잘못된 값은 기본값으로.
- `<html data-theme data-accent>`로 재시작 없이 전환, 고대비 `data-contrast="high"`는 독립 토글로 위에 겹친다(고대비에서는 강조색 프리셋 대신 고정 강조색).
- 깜빡임 방지: `app/theme.ts`가 `main.tsx`의 첫 모듈로 실행되어 렌더 전에 속성을 설정한다. JS 이전의 정적 골격(index.html, CSP상 인라인 스크립트 불가)은 `prefers-color-scheme`를 따른다.
- `tokens.css`의 다크 블록은 명시적 `[data-theme="dark"]`와 미디어 쿼리 두 벌이며, `test/tokens.test.ts`가 동일성을 검사한다.
- UI: 설정 대화상자의 테마(라디오 그룹) + 강조색 견본, 툴바의 빠른 전환 버튼(system → light → dark, 툴팁에 현재 값).
- 테스트: `e2e/theme.spec.ts`(속성 변경, 새로고침 후 유지, 토글 순환, 고대비 겹침).

### 토큰과 컴포넌트
위 4장의 표가 기준이다. 색은 시맨틱 토큰(`--surface`, `--text`, `--accent-text`, `--toolbar-bg` …)만 쓰고, 기존 별칭(`--fg`, `--muted`, `--pane-bg`)은 새 코드에서 쓰지 않는다.
컴포넌트 패턴: IconButton, `.btn` 변형, 툴바(`.tb`, `.tb-group`, `.tb-sep`, `.tb-field`, `.tb-search`), 하단 동작 바, 카드, 대화상자, 배너, 배지, 세그먼트/견본, 토스트, 떠 있는 칩, 빈 상태.

### 해야 할 것 / 하지 말 것
- 하드코딩 색 금지(흰 종이 위 PDF 마커는 예외). 아이콘만 있는 컨트롤에는 반드시 `label`과 툴팁.
- 영역당 주 버튼은 하나. 강조색 텍스트/선택 테두리/링크는 `--accent-text`.
- 라이트, 다크, 고대비 라이트/다크, 파랑 외 강조색 하나 이상을 확인하고 새 색 조합은 대비 스크립트로 검사.
- 정적 영역에 그림자/그라디언트 금지, PDF·pdf.js 레이어 재채색 금지, innerHTML·외부 폰트/아이콘 금지.
- e2e가 쓰는 접근 가능한 이름, `data-testid`, 클래스는 스펙을 함께 고치지 않는 한 바꾸지 않는다.

### Phase B 메모
대화상자(닫기 아이콘, 간격, 단축키 표), 설정(섹션 그룹: 모양/편집기/저장소/도움말, 2열 행, 스위치), 재매칭(배지,
행 호버), 업데이트 모달(진행 막대, 레이어 카드), 정보(브랜드 헤더), 모바일 시트(◀ ▶ ▲ ▼ ⋯ 글리프를 IconButton으로,
⋯ 메뉴의 설정/정보에 텍스트, 어두운 시트 헤더 검토, 휴대폰 목차 시트), CodeMirror 인용 카드 세부, 리콜 표식/하이라이트
토큰화, iPad 툴바 두 줄 줄바꿈(오버플로 메뉴 검토), PDF 비밀번호/오류 오버레이. 각 변경 후 1440 × 900 라이트/다크
(ko-xelatex.pdf), 빈 화면, 고대비, iPad 가로(1180 × 820), 휴대폰(390 × 844)을 확인한다.

### UI 스타일 (professional | fancy | minimal)
테마, 강조색, 고대비와 **독립된** 세 번째 축 `uiStyle`(기본 `professional`). `app/theme.ts`가 `<html data-style>`을 렌더 전에 설정하고 예전 저장값 `overleaf`/`macos`/`notion`은 `professional`/`fancy`/`minimal`로 이전된다.
`theme-color`는 `--toolbar-bg`를 따른다. `app/styles/fancy.css` / `minimal.css`가 토큰(라이트, 다크 명시, 다크 시스템 — 동일 복사본)과 컴포넌트 모양을
덮어쓰며, 색 블록은 모두 `:not([data-contrast="high"])`로 막아 고대비가 항상 우선한다. 메뉴바 토큰도 스타일별로 덮어쓴다.
팬시(fancy) = 밝은 회색 그라디언트 툴바(다크는 그래파이트), 둥근 컨트롤, 알약형 세그먼트, 사이드바형 목차, 부드러운 그림자. 미니멀(minimal) = 툴바 띠 없음(페이지와 같은 색),
테두리 없는 고스트 버튼과 옅은 회색 호버, 얇은 구분선, 넉넉한 여백, 인용 카드는 왼쪽 선 콜아웃. 설정 > 모양 > 스타일에서 CSS 미리보기 타일 세 개로 선택
(`data-testid="settings-style-<id>"`). 대비 검사는 스타일 x 테마 x 강조색 x 고대비 전부, e2e는 `e2e/ui-style.spec.ts`.

### 전체 보기 (대화상자, 분할, 창)
`notes/FullView.tsx`: 복사/저장 출력과 똑같은 텍스트를 **읽기 전용**으로 보여 준다. 대화상자(파일 > 전체 보기), Notes만 있는 창의
**분할**(분리한 Notes 창 또는 PDF를 분리한 메인 창에서 페이지 편집기 옆 반반, 820px 미만이면 위아래), **전체 보기 창**(`?view=full`,
보기 > 전체 보기를 새 창으로, 메뉴바 없음) 세 곳에서 같은 컴포넌트를 쓴다. Markdown | 서식 전환(기본값은 설정 > 편집기 >
"전체 보기 기본 표시", 기본 서식, 페이지 편집기 모드와 독립), 현재 페이지로 스크롤, 따라가기 토글, 섹션마다 "이 페이지로"가 있다.
서식 모드는 페이지 머리 줄(`.cm-fv-page`)에 강조 막대와 채운 칩으로 현재 페이지를 표시하고, Markdown 모드는 섹션 블록 왼쪽 막대로 표시한다.
오프라인 배지는 PDF pane 위에서만 떠 있고, PDF가 없는 창에서는 Notes 아래쪽 막대 안에 들어가 버튼을 가리지 않는다.
