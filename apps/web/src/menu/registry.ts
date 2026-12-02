// Command + menu registry (§2.1 menubar): feature modules register commands where they live and contribute
// them to menus; MenuBar (desktop / iPad) and the iPhone ☰ sheet render the same data. Future tools add their own
// top-level menus with registerMenu(). Signals-based: registrations bump `revision`, and the enabled / checked /
// visible / label callbacks read signals, so a rendering component re-renders when any of them change.
// DOM-free (unit tested in test/menu-registry.test.ts).
import { signal } from "@preact/signals";
import { logEvent } from "../debug/log";
import { normalizeUsageId, recordUsage } from "../debug/usage";

export interface Command {
  id: string;
  label: () => string;
  /**
   * Canonical shortcut ("Mod+S", "Mod+Shift+E", "Alt+G", "Q", "?", "PageDown"). Display only: the key handling
   * stays with the feature. `Mod` is Cmd on macOS and Ctrl elsewhere; `Alt` shows as Option on macOS.
   */
  shortcut?: string;
  run: () => unknown;
  enabled?: () => boolean;
  /** Present → the item is checkable (menuitemcheckbox, or menuitemradio with `kind: "radio"`). */
  checked?: () => boolean;
  kind?: "checkbox" | "radio";
  visible?: () => boolean;
  /** Small attention dot after the label (e.g. an update is known: Settings…, Check for updates…). */
  badge?: () => boolean;
}

/** An entry contributed to a menu. */
export type MenuEntry =
  /** A command id, or "-" for a separator. */
  | string
  | { separator: true }
  | { command: string; label?: () => string }
  | { submenu: string; label: () => string; enabled?: () => boolean; visible?: () => boolean }
  /** Inline item that needs no registered command (dynamic lists such as File ▸ Open recent). */
  | (Omit<Command, "id"> & { id: string; inline: true });

export interface MenuDef {
  id: string;
  label: () => string;
  /** Position in the menubar (File 10, Edit 20, View 30, Go 40, Help 90; tools in between). */
  order: number;
  visible?: () => boolean;
}

export interface ContributionOptions {
  /** Entries of one group stay together; separators are drawn between groups. */
  group?: string;
  /** Sort key: groups are ordered by their lowest `order`, contributions inside a group by `order`. */
  order?: number;
}

export type ResolvedEntry =
  | {
      kind: "item";
      key: string;
      label: string;
      shortcut?: string;
      enabled: boolean;
      role: "menuitem" | "menuitemcheckbox" | "menuitemradio";
      checked?: boolean;
      badge?: boolean;
      run: () => unknown;
    }
  | { kind: "submenu"; key: string; label: string; enabled: boolean; menuId: string }
  | { kind: "separator"; key: string };

interface Contribution {
  menuId: string;
  entries: MenuEntry[] | (() => MenuEntry[]);
  group: string;
  order: number;
  seq: number;
}

const MODIFIER_ORDER = ["Ctrl", "Mod", "Meta", "Alt", "Shift"];

/** Platform display form of a canonical shortcut: "Mod+Shift+E" → "Ctrl+Shift+E" / "Cmd+Shift+E". */
export function formatShortcut(spec: string, mac: boolean): string {
  // "Alt+PageDown / Alt+PageUp" style alternatives are formatted one by one.
  if (spec.includes(" / ")) return spec.split(" / ").map((s) => formatShortcut(s, mac)).join(" / ");
  // A "+" key ("Mod++") is the last character after a separator "+".
  const plusKey = spec === "+" || spec.endsWith("++");
  const parts = (plusKey ? spec.slice(0, -1) : spec).split("+").filter((p) => p !== "");
  const key = plusKey ? "+" : (parts.pop() ?? "");
  const mods = parts.sort((a, b) => MODIFIER_ORDER.indexOf(a) - MODIFIER_ORDER.indexOf(b));
  const shown = mods.map((m) => {
    if (m === "Mod") return mac ? "Cmd" : "Ctrl";
    if (m === "Meta") return mac ? "Cmd" : "Win";
    if (m === "Alt") return mac ? "Option" : "Alt";
    return m;
  });
  return [...shown, key.length === 1 ? key.toUpperCase() : key].join("+");
}

function isSeparator(e: MenuEntry): boolean {
  return e === "-" || (typeof e === "object" && "separator" in e);
}

function errText(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

/** Same command whose `run` also counts one use (debug usage info; ids are normalized there). */
function withUsage<C extends { id: string; run: () => unknown }>(c: C): C {
  return {
    ...c,
    run: () => {
      try {
        recordUsage(c.id);
      } catch {
        /* usage counting must never block a command */
      }
      const id = normalizeUsageId(c.id);
      logEvent("info", "cmd", id);
      try {
        const r = c.run();
        if (r && typeof (r as { then?: unknown }).then === "function") {
          (r as Promise<unknown>).then(undefined, (e: unknown) => logEvent("error", "cmd", `${id} failed: ${errText(e)}`));
        }
        return r;
      } catch (e) {
        logEvent("error", "cmd", `${id} threw: ${errText(e)}`);
        throw e;
      }
    },
  };
}

export function createMenuRegistry() {
  const commands = new Map<string, Command>();
  const menus = new Map<string, MenuDef>();
  const contributions: Contribution[] = [];
  const openHooks = new Map<string, Set<() => void>>();
  let seq = 0;
  /** Bumped on every registration change (read inside resolve* so renderers subscribe). */
  const revision = signal(0);
  const bump = () => void revision.value++;

  function registerCommand(cmd: Command): () => void {
    const wrapped = withUsage(cmd);
    commands.set(cmd.id, wrapped);
    bump();
    return () => {
      if (commands.get(cmd.id) === wrapped) {
        commands.delete(cmd.id);
        bump();
      }
    };
  }

  function registerMenu(def: MenuDef): () => void {
    menus.set(def.id, def);
    bump();
    return () => {
      if (menus.get(def.id) === def) {
        menus.delete(def.id);
        bump();
      }
    };
  }

  function registerMenuItems(menuId: string, entries: MenuEntry[] | (() => MenuEntry[]), opts: ContributionOptions = {}): () => void {
    const c: Contribution = { menuId, entries, group: opts.group ?? "", order: opts.order ?? 0, seq: seq++ };
    contributions.push(c);
    bump();
    return () => {
      const i = contributions.indexOf(c);
      if (i >= 0) {
        contributions.splice(i, 1);
        bump();
      }
    };
  }

  /** Run `cb` whenever menu `menuId` (top-level or submenu) opens, e.g. to refresh a dynamic list. */
  function onMenuOpen(menuId: string, cb: () => void): () => void {
    let set = openHooks.get(menuId);
    if (!set) openHooks.set(menuId, (set = new Set()));
    set.add(cb);
    return () => void set!.delete(cb);
  }

  function notifyOpen(menuId: string): void {
    for (const cb of openHooks.get(menuId) ?? []) {
      try {
        cb();
      } catch (err) {
        console.error("[menu] open hook failed", err);
      }
    }
  }

  function getCommand(id: string): Command | undefined {
    revision.value;
    return commands.get(id);
  }

  /** Visible top-level menus in menubar order. */
  function topMenus(): Array<{ id: string; label: string }> {
    revision.value;
    return [...menus.values()]
      .filter((m) => m.visible?.() ?? true)
      .sort((a, b) => a.order - b.order)
      .map((m) => ({ id: m.id, label: m.label() }));
  }

  function itemFrom(c: Omit<Command, "id">, key: string, label?: () => string, mac = false): ResolvedEntry | null {
    if (c.visible && !c.visible()) return null;
    const checkable = !!c.checked;
    return {
      kind: "item",
      key,
      label: (label ?? c.label)(),
      shortcut: c.shortcut ? formatShortcut(c.shortcut, mac) : undefined,
      enabled: c.enabled?.() ?? true,
      role: checkable ? (c.kind === "radio" ? "menuitemradio" : "menuitemcheckbox") : "menuitem",
      checked: checkable ? !!c.checked!() : undefined,
      badge: c.badge?.() || undefined,
      run: c.run,
    };
  }

  function resolveEntry(e: MenuEntry, mac: boolean, depth: number): ResolvedEntry | null {
    if (typeof e === "string") {
      const cmd = commands.get(e);
      return cmd ? itemFrom(cmd, cmd.id, undefined, mac) : null;
    }
    if ("inline" in e) return itemFrom(withUsage(e), e.id, undefined, mac);
    if ("command" in e) {
      const cmd = commands.get(e.command);
      return cmd ? itemFrom(cmd, cmd.id, e.label, mac) : null;
    }
    if ("submenu" in e) {
      if (e.visible && !e.visible()) return null;
      // Guard against a submenu that (indirectly) contains itself.
      const children = depth < 6 ? resolveMenu(e.submenu, { mac, depth: depth + 1 }) : [];
      const hasItems = children.some((c) => c.kind !== "separator");
      return { kind: "submenu", key: `sub:${e.submenu}`, label: e.label(), enabled: (e.enabled?.() ?? true) && hasItems, menuId: e.submenu };
    }
    return null;
  }

  /** Entries of `menuId` with the current labels / states, separators between groups (never doubled or at an end). */
  function resolveMenu(menuId: string, opts: { mac?: boolean; depth?: number } = {}): ResolvedEntry[] {
    revision.value;
    const mac = opts.mac ?? false;
    const depth = opts.depth ?? 0;
    const mine = contributions.filter((c) => c.menuId === menuId);
    const groupOrder = new Map<string, [number, number]>();
    for (const c of mine) {
      const g = groupOrder.get(c.group);
      if (!g || c.order < g[0] || (c.order === g[0] && c.seq < g[1])) groupOrder.set(c.group, [c.order, c.seq]);
    }
    const groups = [...groupOrder.entries()].sort((a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1]).map(([g]) => g);
    const out: ResolvedEntry[] = [];
    let sepN = 0;
    const pushSep = () => {
      if (out.length > 0 && out[out.length - 1].kind !== "separator") out.push({ kind: "separator", key: `sep${sepN++}` });
    };
    for (const g of groups) {
      pushSep();
      const inGroup = mine.filter((c) => c.group === g).sort((a, b) => a.order - b.order || a.seq - b.seq);
      for (const c of inGroup) {
        let entries: MenuEntry[];
        try {
          entries = typeof c.entries === "function" ? c.entries() : c.entries;
        } catch (err) {
          console.error("[menu] contribution failed", err);
          continue;
        }
        for (const e of entries) {
          if (isSeparator(e)) {
            pushSep();
            continue;
          }
          const r = resolveEntry(e, mac, depth);
          if (r) out.push(r);
        }
      }
    }
    while (out.length > 0 && out[out.length - 1].kind === "separator") out.pop();
    return out;
  }

  return {
    revision,
    registerCommand,
    registerMenu,
    registerMenuItems,
    onMenuOpen,
    notifyOpen,
    getCommand,
    topMenus,
    resolveMenu,
  };
}

export type MenuRegistry = ReturnType<typeof createMenuRegistry>;

// ---- keyboard navigation helpers (pure) ---------------------------------------------------------------

/** Next focusable index from `from` in direction `dir` (wraps; skips separators). -1 when there is none. */
export function stepIndex(entries: ResolvedEntry[], from: number, dir: 1 | -1): number {
  const n = entries.length;
  if (n === 0) return -1;
  let i = from;
  for (let k = 0; k < n; k++) {
    i = i < 0 ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n;
    if (entries[i].kind !== "separator") return i;
  }
  return -1;
}

/** First focusable index (`dir` 1) or last (`dir` -1). */
export function edgeIndex(entries: ResolvedEntry[], dir: 1 | -1): number {
  return stepIndex(entries, -1, dir);
}

/** Type-ahead: the next entry after `from` whose label starts with `ch` (case-insensitive); -1 when none. */
export function matchByChar(entries: ResolvedEntry[], from: number, ch: string): number {
  const n = entries.length;
  const c = ch.toLocaleLowerCase();
  for (let k = 1; k <= n; k++) {
    const i = (Math.max(from, -1) + k + n) % n;
    const e = entries[i];
    if (e.kind !== "separator" && e.label.trim().toLocaleLowerCase().startsWith(c)) return i;
  }
  return -1;
}

// ---- the app-wide registry --------------------------------------------------------------------------------

export const menuRegistry = createMenuRegistry();
export const { registerCommand, registerMenu, registerMenuItems, onMenuOpen } = menuRegistry;

/** Menu ids of the built-in top-level menus (registered in menu/core.ts). */
export const MENU = { file: "file", edit: "edit", view: "view", go: "go", help: "help" } as const;
