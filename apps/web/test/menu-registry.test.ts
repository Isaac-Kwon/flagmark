// Menubar registry (src/menu/registry.ts): ordering, groups / separators, submenus, checkable items, live state,
// shortcut display, keyboard navigation helpers.
import { signal, effect } from "@preact/signals";
import { describe, expect, it } from "vitest";
import { createMenuRegistry, edgeIndex, formatShortcut, matchByChar, stepIndex, type ResolvedEntry } from "../src/menu/registry";

const labels = (es: ResolvedEntry[]) => es.map((e) => (e.kind === "separator" ? "-" : e.label));

function setup() {
  const r = createMenuRegistry();
  r.registerMenu({ id: "help", label: () => "Help", order: 90 });
  r.registerMenu({ id: "file", label: () => "File", order: 10 });
  r.registerMenu({ id: "view", label: () => "View", order: 30 });
  return r;
}

describe("formatShortcut", () => {
  it("uses Ctrl / Alt elsewhere and Cmd / Option on macOS", () => {
    expect(formatShortcut("Mod+S", false)).toBe("Ctrl+S");
    expect(formatShortcut("Mod+S", true)).toBe("Cmd+S");
    expect(formatShortcut("Mod+Shift+E", false)).toBe("Ctrl+Shift+E");
    expect(formatShortcut("Shift+Mod+e", true)).toBe("Cmd+Shift+E");
    expect(formatShortcut("Alt+G", false)).toBe("Alt+G");
    expect(formatShortcut("Alt+G", true)).toBe("Option+G");
    expect(formatShortcut("Alt+PageDown", true)).toBe("Option+PageDown");
    expect(formatShortcut("?", false)).toBe("?");
    expect(formatShortcut("q", false)).toBe("Q");
    expect(formatShortcut("Mod++", false)).toBe("Ctrl++");
    expect(formatShortcut("PageDown / PageUp", false)).toBe("PageDown / PageUp");
  });
});

describe("menu registry", () => {
  it("orders top-level menus and hides invisible ones", () => {
    const r = setup();
    const hidden = signal(false);
    r.registerMenu({ id: "tool", label: () => "Tool", order: 50, visible: () => !hidden.value });
    expect(r.topMenus().map((m) => m.label)).toEqual(["File", "View", "Tool", "Help"]);
    hidden.value = true;
    expect(r.topMenus().map((m) => m.label)).toEqual(["File", "View", "Help"]);
  });

  it("groups contributions, separates groups and never doubles or trails separators", () => {
    const r = setup();
    for (const id of ["open", "recent", "save", "copy", "settings", "quit"]) r.registerCommand({ id, label: () => id, run: () => {} });
    r.registerMenuItems("file", ["settings"], { group: "app", order: 90 });
    r.registerMenuItems("file", ["save", "-", "-", "copy"], { group: "export", order: 30 });
    r.registerMenuItems("file", ["open"], { group: "open", order: 10 });
    r.registerMenuItems("file", ["recent"], { group: "open", order: 11 });
    r.registerMenuItems("file", ["-", "missing-command", "-"], { group: "empty", order: 50 });
    expect(labels(r.resolveMenu("file"))).toEqual(["open", "recent", "-", "save", "-", "copy", "-", "settings"]);
  });

  it("contributions can be removed again and missing commands are skipped", () => {
    const r = setup();
    r.registerCommand({ id: "a", label: () => "A", run: () => {} });
    const off = r.registerMenuItems("view", ["a", "b"]);
    expect(labels(r.resolveMenu("view"))).toEqual(["A"]);
    r.registerCommand({ id: "b", label: () => "B", run: () => {} });
    expect(labels(r.resolveMenu("view"))).toEqual(["A", "B"]);
    off();
    expect(r.resolveMenu("view")).toEqual([]);
  });

  it("resolves checkbox / radio roles, enabled, visible and shortcuts live from signals", () => {
    const r = setup();
    const mode = signal<"light" | "dark">("light");
    const mono = signal(false);
    const hasDoc = signal(false);
    r.registerCommand({ id: "light", label: () => "Light", kind: "radio", checked: () => mode.value === "light", run: () => (mode.value = "light") });
    r.registerCommand({ id: "dark", label: () => "Dark", kind: "radio", checked: () => mode.value === "dark", run: () => (mode.value = "dark") });
    r.registerCommand({ id: "mono", label: () => "Monospace", checked: () => mono.value, run: () => (mono.value = !mono.value) });
    r.registerCommand({ id: "save", label: () => "Save", shortcut: "Mod+S", enabled: () => hasDoc.value, run: () => {} });
    r.registerCommand({ id: "phoneOnly", label: () => "Phone", visible: () => false, run: () => {} });
    r.registerMenuItems("view", ["light", "dark", "-", "mono", "save", "phoneOnly"]);
    const get = (mac = false) => r.resolveMenu("view", { mac });
    let es = get();
    expect(es.map((e) => (e.kind === "item" ? [e.role, e.checked] : e.kind))).toEqual([
      ["menuitemradio", true],
      ["menuitemradio", false],
      "separator",
      ["menuitemcheckbox", false],
      ["menuitem", undefined],
    ]);
    const save = es[4] as Extract<ResolvedEntry, { kind: "item" }>;
    expect(save.enabled).toBe(false);
    expect(save.shortcut).toBe("Ctrl+S");
    expect((get(true)[4] as typeof save).shortcut).toBe("Cmd+S");

    // A renderer reading the menu re-runs when a signal used by enabled / checked changes.
    let runs = 0;
    const stop = effect(() => {
      r.resolveMenu("view");
      runs++;
    });
    (es[1] as typeof save).run();
    hasDoc.value = true;
    stop();
    expect(runs).toBe(3);
    es = get();
    expect((es[0] as typeof save).checked).toBe(false);
    expect((es[1] as typeof save).checked).toBe(true);
    expect((es[4] as typeof save).enabled).toBe(true);
  });

  it("submenus: nested menu ids, disabled when empty, dynamic inline items, open hooks", () => {
    const r = setup();
    const recent = signal<string[]>([]);
    let opened = 0;
    r.registerMenuItems("file", [{ submenu: "file.recent", label: () => "Open recent" }]);
    r.registerMenuItems("file.recent", () => recent.value.map((name) => ({ inline: true as const, id: `r:${name}`, label: () => name, run: () => {} })));
    r.onMenuOpen("file.recent", () => opened++);
    let sub = r.resolveMenu("file")[0];
    expect(sub).toMatchObject({ kind: "submenu", label: "Open recent", enabled: false, menuId: "file.recent" });
    recent.value = ["a.pdf", "b.pdf"];
    sub = r.resolveMenu("file")[0];
    expect(sub).toMatchObject({ kind: "submenu", enabled: true });
    expect(labels(r.resolveMenu("file.recent"))).toEqual(["a.pdf", "b.pdf"]);
    r.notifyOpen("file.recent");
    expect(opened).toBe(1);
    // A submenu that contains itself does not recurse forever.
    r.registerMenuItems("loop", [{ submenu: "loop", label: () => "Loop" }]);
    expect(r.resolveMenu("loop")[0]).toMatchObject({ kind: "submenu", enabled: true });
  });

  it("future tools register their own top-level menu and items", () => {
    const r = setup();
    r.registerMenu({ id: "latex", label: () => "LaTeX", order: 50 });
    r.registerCommand({ id: "latex.merge", label: () => "Merge into .tex…", run: () => {} });
    r.registerMenuItems("latex", ["latex.merge"]);
    expect(r.topMenus().map((m) => m.id)).toEqual(["file", "view", "latex", "help"]);
    expect(labels(r.resolveMenu("latex"))).toEqual(["Merge into .tex…"]);
  });
});

describe("keyboard helpers", () => {
  const item = (label: string): ResolvedEntry => ({ kind: "item", key: label, label, enabled: true, role: "menuitem", run: () => {} });
  const sep: ResolvedEntry = { kind: "separator", key: "s" };
  const es = [item("Open"), item("Open recent"), sep, item("Save"), item("Settings")];

  it("steps over separators and wraps", () => {
    expect(stepIndex(es, -1, 1)).toBe(0);
    expect(stepIndex(es, 1, 1)).toBe(3);
    expect(stepIndex(es, 3, -1)).toBe(1);
    expect(stepIndex(es, 4, 1)).toBe(0);
    expect(stepIndex(es, 0, -1)).toBe(4);
    expect(stepIndex(es, -1, -1)).toBe(4);
    expect(stepIndex([], -1, 1)).toBe(-1);
    expect(edgeIndex(es, 1)).toBe(0);
    expect(edgeIndex(es, -1)).toBe(4);
  });

  it("type-ahead cycles through labels with the same first letter", () => {
    expect(matchByChar(es, -1, "s")).toBe(3);
    expect(matchByChar(es, 3, "S")).toBe(4);
    expect(matchByChar(es, 4, "s")).toBe(3);
    expect(matchByChar(es, 0, "o")).toBe(1);
    expect(matchByChar(es, 0, "x")).toBe(-1);
  });
});
