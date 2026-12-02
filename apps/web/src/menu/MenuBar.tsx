// Top menubar (§2.1): File / Edit / View / Go / Help (+ menus that tools register), rendered from the registry
// (./registry). WAI-ARIA menubar pattern: role=menubar/menu/menuitem(checkbox|radio), roving tabindex.
//   Mouse: click opens, hover switches between open menus, hover opens submenus, outside click / window blur close.
//   Keys:  F10, or Alt pressed and released alone (Windows / Linux; no other key, no IME composition) focuses the bar;
//          ←/→ between menus, ↓/↑ within, Home/End, type-ahead, Enter/Space activates, → opens a submenu, ← closes
//          it, Esc closes (and returns focus to where it was), Tab leaves.
// iPhone (§2.2): one ☰ button that opens the same registry as a list sheet.
import type { HTMLAttributes } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { BrandMark } from "../app/BrandMark";
import { Icon } from "../app/Icon";
import { isPhone } from "../mobile/device";
import { platform } from "../platform/electron";
import { isMac } from "../notes/keys";
import { isEditable } from "../pdf/keys";
import { layoutRect, layoutViewport, uiZoom } from "../app/zoom";
import { MenubarUpdateButton, UpdateModalHost, updateAttention } from "../pwa/UpdateButton";
import { doc } from "../app/state";
import { openRecentDialog } from "../recent/RecentList";
import { isStateOwner } from "../session/role";
import { MENU, edgeIndex, matchByChar, menuRegistry, stepIndex, type ResolvedEntry } from "./registry";
import "./core";
import "./appCommands";
import "./menu.css";

/** env(safe-area-inset-bottom) in px, measured with a hidden probe (env() is not readable from script). */
function safeInsetBottom(): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;bottom:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-bottom,0px)";
  document.body.appendChild(probe);
  const h = probe.offsetHeight;
  probe.remove();
  return h;
}

type ItemEntry = Extract<ResolvedEntry, { kind: "item" }>;
type SubEntry = Extract<ResolvedEntry, { kind: "submenu" }>;

interface Level {
  menuId: string;
  /** Highlighted entry (-1: none, e.g. opened by mouse). */
  idx: number;
}
interface MState {
  /** The menubar has focus / a menu is open. */
  engaged: boolean;
  /** Focused (roving tabindex) / open top-level menu. */
  top: number;
  /** Open menus: [0] = dropdown of `top`, then submenus. Empty: no dropdown. */
  stack: Level[];
  /** Opened from the keyboard (Esc then keeps the menubar focused). */
  kb: boolean;
}

const IDLE: MState = { engaged: false, top: 0, stack: [], kb: false };

/** A modal dialog is open: the menubar is inert behind it. */
const modalOpen = () => typeof document !== "undefined" && !!document.querySelector('[aria-modal="true"]');

function runEntry(e: ItemEntry): void {
  try {
    const r = e.run();
    if (r && typeof (r as Promise<unknown>).then === "function") (r as Promise<unknown>).catch((err) => console.error("[menu] command failed", err));
  } catch (err) {
    console.error("[menu] command failed", err);
  }
}

/** Visible label without the trailing ellipsis (used for type-ahead and test names stay the full label). */
function ItemContent({ e }: { e: ResolvedEntry }) {
  if (e.kind === "separator") return null;
  const mark =
    e.kind === "item" && e.checked !== undefined ? (
      e.role === "menuitemradio" ? (
        <span class={e.checked ? "menu-radio is-on" : "menu-radio"} aria-hidden="true" />
      ) : (
        e.checked && <Icon name="check" size="sm" />
      )
    ) : null;
  return (
    <>
      <span class="menu-mark" aria-hidden="true">
        {mark}
      </span>
      <span class="menu-label">
        {e.label}
        {e.kind === "item" && e.badge && <span class="menu-dot" aria-hidden="true" />}
      </span>
      {e.kind === "item" && e.shortcut && (
        <span class="menu-shortcut" aria-hidden="true">
          {e.shortcut}
        </span>
      )}
      {e.kind === "submenu" && <Icon name="chevron-right" size="sm" class="menu-arrow" />}
    </>
  );
}

function itemProps(e: ItemEntry | SubEntry): HTMLAttributes<HTMLDivElement> {
  const p: HTMLAttributes<HTMLDivElement> = { "aria-disabled": e.enabled ? undefined : "true" };
  if (e.kind === "item") {
    p.role = e.role;
    if (e.checked !== undefined) p["aria-checked"] = e.checked ? "true" : "false";
    if (e.shortcut) p["aria-keyshortcuts"] = e.shortcut.replace(/Cmd/g, "Meta").replace(/Option/g, "Alt");
  } else {
    p.role = "menuitem";
    p["aria-haspopup"] = "menu";
  }
  return p;
}

/** `compact`: one-pane window (detached pane, or the other pane is detached): logo only, never the ☰ form. */
export function MenuBar({ compact = false }: { compact?: boolean }) {
  if (isPhone.value && !compact) return <PhoneMenu />;
  return <DesktopMenuBar compact={compact} />;
}

function DesktopMenuBar({ compact }: { compact: boolean }) {
  const mac = isMac();
  const tops = menuRegistry.topMenus();
  const [st, setSt] = useState<MState>(IDLE);
  const stRef = useRef(st);
  stRef.current = st;
  const rootRef = useRef<HTMLElement>(null);
  const titleRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelRefs = useRef<Array<HTMLDivElement | null>>([]);
  const returnTo = useRef<HTMLElement | null>(null);
  /** Text selection (e.g. in the PDF text layer) when the bar was engaged; WebKit drops it when a menu takes focus. */
  const savedSel = useRef<Range[] | null>(null);
  const attention = updateAttention.value;

  const levels = st.stack.map((l) => ({ ...l, entries: menuRegistry.resolveMenu(l.menuId, { mac }) }));

  // ---- state transitions ---------------------------------------------------------------------------
  const remember = () => {
    if (stRef.current.engaged) return;
    const a = document.activeElement;
    returnTo.current = a instanceof HTMLElement && a !== document.body && !rootRef.current?.contains(a) ? a : null;
    const sel = getSelection();
    savedSel.current =
      sel && sel.rangeCount > 0 && !sel.isCollapsed ? Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i).cloneRange()) : null;
  };
  const restoreFocus = () => {
    const el = returnTo.current;
    returnTo.current = null;
    if (el && el.isConnected) el.focus({ preventScroll: true });
    else if (rootRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    const ranges = savedSel.current;
    savedSel.current = null;
    const sel = getSelection();
    if (ranges && sel && sel.isCollapsed && !isEditable(document.activeElement) && ranges.every((r) => r.startContainer.isConnected)) {
      sel.removeAllRanges();
      for (const r of ranges) sel.addRange(r);
    }
  };
  const closeAll = (restore: boolean) => {
    setSt((s) => ({ ...IDLE, top: s.top }));
    if (restore) restoreFocus();
    else {
      returnTo.current = null;
      savedSel.current = null;
    }
  };
  const openTop = (i: number, pick: "none" | "first" | "last", kb: boolean) => {
    const m = tops[(i + tops.length) % tops.length];
    if (!m) return;
    menuRegistry.notifyOpen(m.id);
    const entries = menuRegistry.resolveMenu(m.id, { mac });
    const idx = pick === "first" ? edgeIndex(entries, 1) : pick === "last" ? edgeIndex(entries, -1) : -1;
    setSt({ engaged: true, top: (i + tops.length) % tops.length, stack: [{ menuId: m.id, idx }], kb });
  };
  const openSub = (level: number, e: SubEntry, focusFirst: boolean) => {
    if (!e.enabled) return;
    menuRegistry.notifyOpen(e.menuId);
    const entries = menuRegistry.resolveMenu(e.menuId, { mac });
    setSt((s) => {
      const base = s.stack.slice(0, level + 1);
      const cur = s.stack[level + 1];
      if (cur && cur.menuId === e.menuId && !focusFirst) return s;
      return { ...s, stack: [...base, { menuId: e.menuId, idx: focusFirst ? edgeIndex(entries, 1) : -1 }] };
    });
  };
  const setIdx = (level: number, idx: number, keepDeeper = false) =>
    setSt((s) => {
      if (!s.stack[level]) return s;
      const stack = keepDeeper ? [...s.stack] : s.stack.slice(0, level + 1);
      stack[level] = { ...stack[level], idx };
      return { ...s, stack };
    });
  const activate = (level: number, e: ResolvedEntry) => {
    if (e.kind === "submenu") {
      openSub(level, e, true);
      return;
    }
    if (e.kind !== "item" || !e.enabled) return;
    // Close, put focus back where it was, then run inside the same event (user gesture: file chooser, window.open).
    closeAll(true);
    runEntry(e);
  };
  const toggleFromKeyboard = () => {
    if (stRef.current.engaged) {
      closeAll(true);
      return;
    }
    remember();
    setSt({ engaged: true, top: 0, stack: [], kb: true });
  };

  // ---- focus + placement after every change ------------------------------------------------------------
  useLayoutEffect(() => {
    // Place the open panels: dropdown under its title, submenus beside their parent item (flipped / clamped).
    // Layout px: under Settings ▸ Interface size, viewport rects are zoomed and style lengths are not (app/zoom.ts).
    const z = uiZoom();
    const vw = layoutViewport(z).width;
    // The bottom edge stops above the home indicator / rounded screen corners (iPhone, iPad; 0 elsewhere).
    const vh = layoutViewport(z).height - (st.stack.length ? safeInsetBottom() : 0);
    st.stack.forEach((l, k) => {
      const panel = panelRefs.current[k];
      if (!panel) return;
      const w = panel.offsetWidth;
      const h = panel.offsetHeight;
      let left: number;
      let top: number;
      if (k === 0) {
        const el = titleRefs.current[st.top];
        const r = el ? layoutRect(el, z) : null;
        if (!r) return;
        left = Math.min(r.left, vw - w - 4);
        top = r.bottom;
        panel.style.maxHeight = `${Math.max(120, vh - top - 8)}px`;
      } else {
        const parentPanel = panelRefs.current[k - 1];
        const item = parentPanel?.querySelector<HTMLElement>(`[data-idx="${st.stack[k - 1].idx}"]`);
        const r = item ? layoutRect(item, z) : null;
        const pr = parentPanel ? layoutRect(parentPanel, z) : null;
        if (!r || !pr) return;
        left = pr.right - 3;
        if (left + w > vw - 4) left = Math.max(4, pr.left - w + 3);
        top = Math.max(4, Math.min(r.top - 5, vh - h - 4));
      }
      panel.style.left = `${Math.max(4, left)}px`;
      panel.style.top = `${top}px`;
    });
    if (!st.engaged) return;
    // Focus: the deepest highlighted item, else the open dropdown, else the focused title.
    let target: HTMLElement | null | undefined = null;
    for (let k = st.stack.length - 1; k >= 0 && !target; k--) {
      if (st.stack[k].idx >= 0) target = panelRefs.current[k]?.querySelector<HTMLElement>(`[data-idx="${st.stack[k].idx}"]`);
    }
    if (!target && st.stack.length > 0) target = panelRefs.current[0];
    if (!target) target = titleRefs.current[st.top];
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    if (target?.classList.contains("menu-item")) target.scrollIntoView?.({ block: "nearest" });
  });

  // ---- global keys (F10, Alt alone), outside clicks, window blur ----------------------------------------
  useEffect(() => {
    let armed = false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F10" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        armed = false;
        if (modalOpen()) return;
        e.preventDefault();
        toggleFromKeyboard();
        return;
      }
      if (e.key === "Alt") {
        // Arm on a lone Alt (Option on macOS types characters and has no such convention; AltGr reports "AltGraph").
        if (!e.repeat) armed = !isMac() && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing;
        return;
      }
      armed = false;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || !armed) return;
      armed = false;
      if (e.isComposing || modalOpen()) return;
      e.preventDefault();
      toggleFromKeyboard();
    };
    const disarm = () => void (armed = false);
    const onPointerDown = (e: Event) => {
      armed = false;
      const s = stRef.current;
      if (s.engaged && !rootRef.current?.contains(e.target as Node)) closeAll(false);
    };
    const onBlur = () => {
      armed = false;
      if (stRef.current.engaged) closeAll(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("compositionstart", disarm, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("compositionstart", disarm, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  // ---- keyboard inside the bar / menus ---------------------------------------------------------------
  const onKeyDown = (e: KeyboardEvent) => {
    const s = stRef.current;
    if (!s.engaged || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || (e.altKey && e.key !== "Alt")) {
      // A shortcut while a menu is open: close it and let the shortcut through.
      if (s.stack.length) closeAll(true);
      return;
    }
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (s.stack.length === 0) {
      // Focus on a menu title.
      switch (e.key) {
        case "ArrowRight":
        case "ArrowLeft": {
          handled();
          const n = tops.length;
          setSt({ ...s, top: (s.top + (e.key === "ArrowRight" ? 1 : -1) + n) % n });
          return;
        }
        case "Home":
        case "End":
          handled();
          setSt({ ...s, top: e.key === "Home" ? 0 : tops.length - 1 });
          return;
        case "ArrowDown":
        case "Enter":
        case " ":
          handled();
          openTop(s.top, "first", true);
          return;
        case "ArrowUp":
          handled();
          openTop(s.top, "last", true);
          return;
        case "Escape":
          handled();
          closeAll(true);
          return;
        case "Tab":
          closeAll(false);
          return;
      }
      if (e.key.length === 1 && e.key !== " ") {
        handled();
        const c = e.key.toLocaleLowerCase();
        const n = tops.length;
        for (let k = 1; k <= n; k++) {
          const i = (s.top + k) % n;
          if (tops[i].label.toLocaleLowerCase().startsWith(c)) {
            setSt({ ...s, top: i });
            break;
          }
        }
      }
      return;
    }
    const k = s.stack.length - 1;
    const entries = levels[k]?.entries ?? [];
    const idx = s.stack[k].idx;
    const cur = idx >= 0 ? entries[idx] : undefined;
    switch (e.key) {
      case "ArrowDown":
        handled();
        setIdx(k, stepIndex(entries, idx, 1));
        return;
      case "ArrowUp":
        handled();
        setIdx(k, stepIndex(entries, idx, -1));
        return;
      case "Home":
        handled();
        setIdx(k, edgeIndex(entries, 1));
        return;
      case "End":
        handled();
        setIdx(k, edgeIndex(entries, -1));
        return;
      case "ArrowRight":
        handled();
        if (cur?.kind === "submenu" && cur.enabled) openSub(k, cur, true);
        else openTop(s.top + 1, "first", true);
        return;
      case "ArrowLeft":
        handled();
        if (k > 0) setSt({ ...s, stack: s.stack.slice(0, k) });
        else openTop(s.top - 1, "first", true);
        return;
      case "Enter":
      case " ":
        handled();
        if (cur) activate(k, cur);
        return;
      case "Escape":
        handled();
        if (k > 0) setSt({ ...s, stack: s.stack.slice(0, k) });
        else if (s.kb) setSt({ ...s, stack: [] });
        else closeAll(true);
        return;
      case "Tab":
        handled();
        closeAll(true);
        return;
    }
    if (e.key.length === 1) {
      handled();
      const i = matchByChar(entries, idx, e.key);
      if (i >= 0) setIdx(k, i);
    }
  };

  const onFocusOut = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && !rootRef.current?.contains(to) && stRef.current.engaged) {
      // Focus left for somewhere else (Tab, a click into a field): forget the return target.
      returnTo.current = null;
      setSt((s) => ({ ...IDLE, top: s.top }));
    }
  };

  const openIdx = st.stack.length > 0 ? st.top : -1;
  return (
    <header ref={rootRef} class={compact ? "menubar menubar--compact" : "menubar"} onKeyDown={onKeyDown} onFocusOut={onFocusOut} data-testid="menubar">
      {/* The desktop shell keeps the native title bar, which already shows the app icon and name (as the installed
          PWA does: menu.css drops the brand under display-mode: standalone). */}
      {!platform.isElectron && (
        <span class="menubar-brand" title="PDF Reviewer">
          <BrandMark />
          {!compact && <span class="menubar-brand-name">PDF Reviewer</span>}
        </span>
      )}
      <div class="menubar-menus" role="menubar" aria-label={t("menu.bar", "Application menu")}>
        {tops.map((m, i) => (
          <button
            type="button"
            key={m.id}
            ref={(el) => void (titleRefs.current[i] = el)}
            id={`menubar-${m.id}`}
            class={openIdx === i ? "menubar-item is-open" : "menubar-item"}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={openIdx === i}
            tabIndex={i === st.top ? 0 : -1}
            data-menu={m.id}
            onMouseDown={(e) => {
              // Keep the caret / PDF text selection where it is; the menu takes focus itself.
              e.preventDefault();
              if (e.button !== 0) return;
              if (openIdx === i) closeAll(true);
              else {
                remember();
                openTop(i, "none", false);
              }
            }}
            onMouseEnter={() => {
              if (stRef.current.stack.length > 0 && stRef.current.top !== i) openTop(i, "none", stRef.current.kb);
            }}
            onFocus={() => {
              // Tab into the bar (roving tabindex): engage without opening.
              if (!stRef.current.engaged) setSt({ ...IDLE, engaged: true, top: i });
            }}
          >
            {m.label}
            {m.id === MENU.help && attention && <span class="menu-dot" aria-hidden="true" />}
          </button>
        ))}
      </div>
      {levels.map((l, k) => (
        <div
          key={`${k}:${l.menuId}`}
          ref={(el) => void (panelRefs.current[k] = el)}
          class={k === 0 ? "menu" : "menu menu--sub"}
          role="menu"
          tabIndex={-1}
          aria-labelledby={k === 0 ? `menubar-${tops[st.top]?.id}` : undefined}
          aria-label={k > 0 ? (levels[k - 1].entries[st.stack[k - 1].idx]?.kind === "submenu" ? (levels[k - 1].entries[st.stack[k - 1].idx] as SubEntry).label : undefined) : undefined}
          data-menu={l.menuId}
          onMouseDown={(e) => e.preventDefault()}
        >
          {l.entries.map((e, i) =>
            e.kind === "separator" ? (
              <div key={e.key} role="separator" class="menu-sep" />
            ) : (
              <div
                key={e.key}
                {...itemProps(e)}
                class={i === l.idx ? "menu-item is-active" : "menu-item"}
                tabIndex={-1}
                data-idx={i}
                data-cmd={e.key}
                aria-expanded={e.kind === "submenu" ? st.stack[k + 1]?.menuId === e.menuId : undefined}
                onMouseMove={() => {
                  const s = stRef.current;
                  if (s.stack[k]?.idx === i && (e.kind !== "submenu" || s.stack[k + 1]?.menuId === e.menuId)) return;
                  if (e.kind === "submenu") {
                    setIdx(k, i, true);
                    openSub(k, e, false);
                  } else setIdx(k, i);
                }}
                onClick={() => activate(k, e)}
              >
                <ItemContent e={e} />
              </div>
            ),
          )}
        </div>
      ))}
      <MenubarUpdateButton />
      <MenubarRecentButton />
      <UpdateModalHost />
    </header>
  );
}

/**
 * "Recent documents" at the right end of the bar (the update button, when shown, sits just left of it). Only in
 * the window that owns the session and only while a document is open: the open screen lists them inline.
 */
function MenubarRecentButton() {
  if (!isStateOwner() || !doc.value) return null;
  const label = t("recent.title", "Recent documents");
  return (
    <button
      type="button"
      class="menubar-recent"
      data-testid="recent-docs"
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void openRecentDialog()}
    >
      <span>{label}</span>
    </button>
  );
}

// ---- iPhone: ☰ button + list sheet (§2.2) -----------------------------------------------------------------

interface SheetRow {
  entry: ItemEntry | SubEntry;
  depth: number;
}

function sheetRows(menuId: string, depth: number, mac: boolean, out: SheetRow[], path: Set<string>): void {
  for (const e of menuRegistry.resolveMenu(menuId, { mac })) {
    if (e.kind === "separator") continue;
    out.push({ entry: e, depth });
    if (e.kind === "submenu" && e.enabled && !path.has(e.menuId) && depth < 4) {
      menuRegistry.notifyOpen(e.menuId);
      sheetRows(e.menuId, depth + 1, mac, out, new Set([...path, e.menuId]));
    }
  }
}

function PhoneMenu() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const btnRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const attention = updateAttention.value;
  const mac = isMac();
  const tops = menuRegistry.topMenus();
  const groups = open
    ? tops.map((m) => {
        const rows: SheetRow[] = [];
        sheetRows(m.id, 0, mac, rows, new Set([m.id]));
        return { ...m, rows };
      })
    : [];
  const flat = groups.flatMap((g) => g.rows.filter((r) => r.entry.kind === "item"));

  useEffect(() => {
    if (open) for (const m of tops) menuRegistry.notifyOpen(m.id);
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    sheetRef.current?.querySelector<HTMLElement>(`[data-flat="${active}"]`)?.focus({ preventScroll: false });
  });

  const close = () => {
    setOpen(false);
    btnRef.current?.focus({ preventScroll: true });
  };
  const run = (e: ItemEntry) => {
    if (!e.enabled) return;
    setOpen(false);
    btnRef.current?.focus({ preventScroll: true });
    runEntry(e);
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape" || ev.key === "Tab") {
      ev.preventDefault();
      ev.stopPropagation();
      close();
      return;
    }
    let next = -1;
    if (ev.key === "ArrowDown") next = (active + 1) % flat.length;
    else if (ev.key === "ArrowUp") next = (active - 1 + flat.length) % flat.length;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = flat.length - 1;
    else if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      ev.stopPropagation();
      const e = flat[active]?.entry;
      if (e?.kind === "item") run(e);
      return;
    } else return;
    ev.preventDefault();
    ev.stopPropagation();
    setActive(next);
  };

  let n = 0;
  // The update modal is a sibling of the bar, not inside it: the fixed bar is a stacking context below the notes
  // sheet (menu.css), so a modal inside it would open hidden behind the sheet whenever a PDF is open.
  return (
    <>
    <header class={open ? "menubar menubar--phone is-open" : "menubar menubar--phone"} data-testid="menubar">
      <button
        ref={btnRef}
        type="button"
        class="menubar-item menubar-burger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("menu.button", "Menu")}
        title={t("menu.button", "Menu")}
        data-testid="menu-button"
        onClick={() => {
          setActive(0);
          setOpen((o) => !o);
        }}
      >
        <Icon name="menu" />
        {attention && <span class="menu-dot" aria-hidden="true" />}
      </button>
      <span class="menubar-brand">
        <BrandMark />
        <span class="menubar-brand-name">PDF Reviewer</span>
      </span>
      <MenubarUpdateButton short />
      <MenubarRecentButton />
      {open && (
        <>
          <div class="menu-sheet-backdrop" onClick={close} />
          <div ref={sheetRef} class="menu menu-sheet" role="menu" aria-label={t("menu.button", "Menu")} onKeyDown={onKeyDown}>
            {groups.map((g) => (
              <div key={g.id} role="group" aria-labelledby={`msheet-${g.id}`} class="menu-sheet-group">
                <div id={`msheet-${g.id}`} class="menu-sheet-head" role="presentation">
                  {g.label}
                </div>
                {g.rows.map((r) => {
                  const e = r.entry;
                  if (e.kind === "submenu") {
                    return (
                      <div key={e.key} class="menu-sheet-sub" role="presentation" style={{ "--depth": r.depth }}>
                        {e.label}
                      </div>
                    );
                  }
                  const flatIdx = n++;
                  return (
                    <div
                      key={e.key}
                      {...itemProps(e)}
                      class={flatIdx === active ? "menu-item is-active" : "menu-item"}
                      style={{ "--depth": r.depth }}
                      tabIndex={-1}
                      data-flat={flatIdx}
                      data-cmd={e.key}
                      onClick={() => run(e)}
                    >
                      <ItemContent e={e} />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </header>
    <UpdateModalHost />
    </>
  );
}
