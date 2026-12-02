// Canonical shortcut specs shared by the menu items and the shortcut table (§6) so both always show the same keys.
// Display form: formatShortcut() in ./registry (Cmd / Option on macOS).
export const SHORTCUTS = {
  save: "Mod+S",
  copy: "Mod+Shift+E",
  gotoPage: "Alt+G",
  quote: "Q",
  quoteAlt: "Alt+Q",
  area: "A",
  areaAlt: "Alt+A",
  update: "Alt+U",
  help: "?",
  nextPage: "PageDown",
  prevPage: "PageUp",
  nextNotes: "Alt+PageDown",
  prevNotes: "Alt+PageUp",
  undo: "Mod+Z",
  redo: "Mod+Shift+Z",
  menubar: "F10",
  // AI (ai/menu.ts; handled in notes/keyboardShortcuts.tsx, only while AI is set up).
  aiPolish: "Alt+P",
  aiAsk: "Alt+K",
  aiPanel: "Alt+I",
  // Notes editor formatting (notes/mdFormat.ts formatForKey decides the keys).
  bold: "Mod+B",
  italic: "Mod+I",
  strike: "Mod+Shift+X",
  code: "Mod+E",
  bullet: "Mod+Shift+8",
  numbered: "Mod+Shift+7",
  task: "Mod+Shift+9",
  quoteBlock: "Mod+Shift+.",
  check: "Mod+Enter",
  // Review tags 1-9 in Settings ▸ Tags order (notes/keyboardShortcuts.tsx). Browsers keep Ctrl/Cmd+1-9 for their
  // tabs, so Alt+1-9 is the alternative there.
  tag: "Mod+1",
  tagAlt: "Alt+1",
  // Pane focus (app/paneFocus.ts).
  paneLeft: "Ctrl+Alt+←",
  paneRight: "Ctrl+Alt+→",
  // Overall comment pane <-> page notes (notes/OverallPane.tsx), when the Notes pane is split.
  paneUp: "Ctrl+Alt+↑",
  paneDown: "Ctrl+Alt+↓",
} as const;
