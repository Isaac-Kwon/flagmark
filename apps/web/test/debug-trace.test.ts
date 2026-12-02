import type { TraceEl } from "../src/debug/trace";
import { beforeEach, describe as suite, expect, it, vi } from "vitest";

interface FakeOpts {
  tag?: string;
  attrs?: Record<string, string>;
  text?: string;
  parent?: TraceEl | null;
  [k: string]: unknown;
}

function el(o: FakeOpts = {}): TraceEl {
  const attrs = o.attrs ?? {};
  const { tag, attrs: _a, text, parent, ...rest } = o;
  return {
    tagName: (tag ?? "div").toUpperCase(),
    getAttribute: (n: string) => (n in attrs ? attrs[n]! : null),
    textContent: text ?? "",
    parentElement: parent ?? null,
    ...rest,
  };
}

const SECRET = "TOPSECRET-document-text";

function stubStorage() {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

async function fresh(level: "debug" | "info" | "off" = "debug") {
  vi.resetModules();
  stubStorage();
  const log = await import("../src/debug/log");
  const tr = await import("../src/debug/trace");
  if (level !== "off") {
    log.startLogRecording(level);
    log.clearLog();
  }
  tr.resetTrace();
  // Region / descriptor tests: every label is "a UI string" except the secret (the real allowlist is tested below).
  tr.setLabelAllowlistForTests((text) => !text.includes(SECRET));
  const lines = () => {
    tr.flushTrace();
    return log.logEntries().filter((e) => e.src === "input").map((e) => e.msg);
  };
  return { log, tr, lines };
}

beforeEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.useRealTimers();
});

suite("describe", () => {
  it("prefers testid, adds a label and the dialog title", async () => {
    const { tr } = await fresh();
    const dlg = el({ attrs: { role: "dialog", "aria-label": "Debug information" } });
    const btn = el({ tag: "button", attrs: { "data-testid": "debug-copy-log", class: "btn btn--ghost x" }, text: "  Copy  \n log ", parent: dlg });
    expect(tr.describe(btn)).toBe('button[data-testid=debug-copy-log] "Copy log" in dialog "Debug information"');
  });
  it("uses id / role / classes when there is no testid and aria-label as label", async () => {
    const { tr } = await fresh();
    expect(tr.describe(el({ tag: "div", attrs: { class: "a b c" } }))).toBe("div.a.b");
    expect(tr.describe(el({ tag: "span", attrs: { id: "x", "aria-label": "Close", role: "button" } }))).toBe('span#x[role=button] "Close"');
    expect(tr.describe(el({ tag: "input", attrs: { name: "q", type: "search" } }))).toBe("input[name=q][type=search]");
  });
  it("finds the dialog title through aria-labelledby and .dlg-title", async () => {
    const { tr } = await fresh();
    const t = el({ text: "From labelledby" });
    const d1 = el({ attrs: { role: "dialog", "aria-labelledby": "t1" }, ownerDocument: { getElementById: () => t } });
    expect(tr.describe(el({ tag: "button", text: "OK", parent: d1 }))).toContain('dialog "From labelledby"');
    const d2 = el({ attrs: { role: "dialog" }, querySelector: () => el({ text: "Dlg title" }) });
    expect(tr.describe(el({ tag: "button", text: "OK", parent: d2 }))).toContain('dialog "Dlg title"');
  });
  it("names the pane and truncates to 160 chars", async () => {
    const { tr } = await fresh();
    const pane = el({ tag: "section", attrs: { class: "pane pane--notes" } });
    expect(tr.describe(el({ tag: "button", text: "Save", parent: pane }))).toBe('button "Save" in notes pane');
    expect(tr.describe(el({ tag: "div", attrs: { "data-testid": "x".repeat(400) } })).length).toBeLessThanOrEqual(160);
  });
  it("never leaks text from privacy regions or form controls", async () => {
    const { tr } = await fresh();
    const page = el({ attrs: { class: "page", "data-page-number": "3" }, text: SECRET });
    const layer = el({ attrs: { class: "textLayer" }, text: SECRET, parent: page });
    const span = el({ tag: "span", text: SECRET, attrs: { title: SECRET, "aria-label": SECRET, role: "button" }, parent: layer });
    expect(tr.describe(span)).toBe("span[role=button] in pdf page 3 text layer");
    expect(tr.describe(page)).toBe("div.page in pdf page 3");

    const cm = el({ attrs: { class: "cm-editor" }, text: SECRET });
    const line = el({ tag: "button", text: SECRET, attrs: { "aria-label": SECRET, name: SECRET, id: SECRET }, parent: el({ attrs: { class: "cm-content", contenteditable: "true" }, parent: cm }) });
    expect(tr.describe(line)).not.toContain(SECRET);
    expect(tr.describe(line)).toContain("notes editor");

    const recent = el({ tag: "ul", attrs: { class: "recent-list" }, text: SECRET });
    const item = el({ tag: "button", text: SECRET, attrs: { title: SECRET }, parent: el({ tag: "li", parent: recent }) });
    expect(tr.describe(item)).toBe("button in recent documents");

    const ai = el({ attrs: { "data-testid": "ai-panel" }, text: SECRET });
    expect(tr.describe(el({ tag: "button", text: SECRET, parent: ai }))).not.toContain(SECRET);
    expect(tr.describe(el({ tag: "textarea", text: SECRET, attrs: { role: "button" } }))).not.toContain(SECRET);
    for (const sel of ["fv-cm", "fv-raw", "fv-text", "fv-email", "fv-file", "menubar-recent"]) {
      expect(tr.describe(el({ tag: "button", text: SECRET, parent: el({ attrs: { class: sel }, text: SECRET }) }))).not.toContain(SECRET);
    }
  });
  it("climbs from an icon to the button for clicks", async () => {
    const { tr } = await fresh();
    const b = el({ tag: "button", text: "Go" });
    expect(tr.interactiveTarget(el({ tag: "path", parent: el({ tag: "svg", parent: b }) }))).toBe(b);
    const lone = el({ tag: "p" });
    expect(tr.interactiveTarget(lone)).toBe(lone);
  });
});

suite("keys", () => {
  it("formats combos", async () => {
    const { tr } = await fresh();
    expect(tr.formatKey({ key: "s", ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+S");
    expect(tr.formatKey({ key: "Tab", shiftKey: true })).toBe("Shift+Tab");
    expect(tr.formatKey({ key: " ", metaKey: true })).toBe("Meta+Space");
    expect(tr.formatKey({ key: "F5" })).toBe("F5");
  });
  it("logs combos and named keys, collapses repeats, ignores bare modifiers", async () => {
    const { tr, lines } = await fresh();
    const b = el({ tag: "button", text: "Go" });
    tr.onKeyDown({ key: "Control", ctrlKey: true, target: b });
    tr.onKeyDown({ key: "s", ctrlKey: true, target: b });
    tr.onKeyDown({ key: "ArrowDown", target: b });
    tr.onKeyDown({ key: "ArrowDown", target: b, repeat: true });
    tr.onKeyDown({ key: "ArrowDown", target: b, repeat: true });
    tr.onKeyDown({ key: "Escape", target: b });
    expect(lines()).toEqual([
      'key Ctrl+S on button "Go"',
      'key ArrowDown on button "Go" (x3)',
      'key Escape on button "Go"',
    ]);
  });
  it("aggregates typing as a count only and never logs the characters", async () => {
    const { tr, lines } = await fresh();
    const ta = el({ tag: "textarea", attrs: { "data-testid": "note" }, value: SECRET });
    for (const ch of "hello") tr.onKeyDown({ key: ch, target: ta });
    tr.onCompositionEnd({ data: "한글", target: ta });
    tr.onInput({ target: ta });
    tr.onKeyDown({ key: "Enter", target: ta });
    const out = lines();
    expect(out[0]).toBe(`typed 7 chars in textarea[data-testid=note] len=${SECRET.length}`);
    expect(out[1]).toBe("key Enter on textarea[data-testid=note]");
    expect(out.join("\n")).not.toMatch(/hello|한글|TOPSECRET/);
  });
  it("flushes typing on focus change and logs plain keys outside text entry", async () => {
    const { tr, lines } = await fresh();
    const inp = el({ tag: "input", attrs: { type: "text", id: "q" } });
    tr.onKeyDown({ key: "a", target: inp });
    tr.onFocusIn({ target: el({ tag: "button", text: "Next" }) });
    tr.onKeyDown({ key: "j", target: el({ tag: "button", text: "Next" }) });
    expect(lines()).toEqual(['typed 1 chars in input#q[type=text]', 'focus button "Next"', 'key J on button "Next"']);
  });
  it("skips IME composition keydowns and repeated focus on the same element", async () => {
    const { tr, lines } = await fresh();
    const inp = el({ tag: "input", attrs: { type: "text" } });
    tr.onKeyDown({ key: "Process", keyCode: 229, target: inp });
    tr.onKeyDown({ key: "a", isComposing: true, target: inp });
    tr.onFocusIn({ target: inp });
    tr.onFocusIn({ target: inp });
    expect(lines()).toEqual(["focus input[type=text]"]);
  });
  it("logs only 'changed' for secret-ish fields, with no length", async () => {
    const { tr, lines } = await fresh();
    const k = el({ tag: "input", attrs: { type: "text", name: "apiKey" }, value: "sk-ant-abcdefghijklmnop" });
    for (const ch of "sk-ant") tr.onKeyDown({ key: ch, target: k });
    tr.onInput({ target: k });
    const pw = el({ tag: "input", attrs: { type: "password" }, value: "hunter2" });
    tr.onInput({ target: pw });
    tr.onChange({ target: pw });
    const out = lines();
    expect(out).toEqual(["changed in input[name=apiKey][type=text]", "changed in input[type=password]", "changed in input[type=password]"]);
    expect(out.join("\n")).not.toMatch(/len=|\d chars|hunter|sk-/);
  });
});

suite("form changes, clipboard, drop", () => {
  it("logs checkbox state, select value and text, range value", async () => {
    const { tr, lines } = await fresh();
    tr.onChange({ target: el({ tag: "input", attrs: { type: "checkbox", id: "c" }, checked: true }) });
    tr.onChange({
      target: el({
        tag: "select", attrs: { id: "s" }, selectedIndex: 1, value: "ko",
        options: [{ value: "en", text: "English", selected: false }, { value: "ko", text: "한국어", selected: true }],
      }),
    });
    tr.onChange({ target: el({ tag: "input", attrs: { type: "range" }, value: "150" }) });
    expect(lines()).toEqual([
      "change checkbox checked=true in input#c[type=checkbox]",
      'change select value="ko" text="한국어" in select#s',
      "change range value=150 in input[type=range]",
    ]);
  });
  it("logs paste/copy/cut as lengths only", async () => {
    const { tr, lines } = await fresh();
    const ta = el({ tag: "textarea", attrs: { id: "n" }, selectionStart: 2, selectionEnd: 9 });
    tr.onPaste({ target: ta, clipboardData: { getData: () => SECRET } });
    tr.onCopy({ target: ta });
    tr.onCut({ target: ta });
    const out = lines();
    expect(out).toEqual([`paste len=${SECRET.length} in textarea#n`, "copy len=7 in textarea#n", "cut len=7 in textarea#n"]);
  });
  it("logs dropped files by type and size, never by name", async () => {
    const { tr, lines } = await fresh();
    tr.onDrop({
      target: el({ attrs: { "data-testid": "dropzone" } }),
      dataTransfer: { files: [{ type: "application/pdf", size: 1234, name: "private.pdf" } as { type: string; size: number }, { type: "", size: 5 }] },
    });
    expect(lines()).toEqual(["drop 2 files [application/pdf:1234, ?:5] on div[data-testid=dropzone]"]);
  });
});

suite("pointer", () => {
  it("logs button, count, modifiers, position and the interactive target", async () => {
    const { tr, lines } = await fresh();
    const b = el({ tag: "button", attrs: { "data-testid": "go" }, text: "Go" });
    tr.onClick({ target: el({ tag: "svg", parent: b }), button: 0, detail: 1, clientX: 512.4, clientY: 388 });
    tr.onClick({ target: b, button: 0, detail: 2, ctrlKey: true, shiftKey: true, clientX: 1, clientY: 2, pointerType: "touch" });
    tr.onContextMenu({ target: b, clientX: 3, clientY: 4 });
    tr.onAuxClick({ target: b, button: 1, detail: 1, clientX: 5, clientY: 6 });
    tr.onClick({ target: b, button: 0, detail: 0 });
    expect(lines()).toEqual([
      'click L #1 button[data-testid=go] "Go" @ (512,388)',
      'click L+Ctrl+Shift #2 touch button[data-testid=go] "Go" @ (1,2)',
      'contextmenu R #0 button[data-testid=go] "Go" @ (3,4)',
      'auxclick M #1 button[data-testid=go] "Go" @ (5,6)',
      'click kbd button[data-testid=go] "Go"',
    ]);
  });
  it("logs a splitter drag with start and end", async () => {
    const { tr, lines } = await fresh();
    const s = el({ attrs: { class: "pane-resize-handle" } });
    tr.onPointerDown({ target: el({ tag: "span", parent: s }), clientX: 10, clientY: 20 });
    tr.onPointerUp({ clientX: 110, clientY: 22 });
    tr.onPointerDown({ target: el({ tag: "button" }), clientX: 1, clientY: 1 });
    tr.onPointerUp({ clientX: 1, clientY: 1 });
    expect(lines()).toEqual(["drag div.pane-resize-handle from (10,20) to (110,22)"]);
  });
});

suite("debounced", () => {
  it("coalesces scroll per element and sums ctrl-wheel", async () => {
    const { tr, lines } = await fresh();
    const sc = el({ attrs: { class: "pdf-scroll" }, scrollTop: 100.4, scrollLeft: 0, scrollHeight: 5000 });
    tr.onScroll({ target: sc });
    tr.onScroll({ target: sc });
    tr.onWheel({ target: sc, ctrlKey: true, deltaY: -100 });
    tr.onWheel({ target: sc, ctrlKey: true, deltaY: -20 });
    tr.onWheel({ target: sc, deltaY: 50 });
    expect(lines()).toEqual(["scroll div.pdf-scroll top=100 left=0 of h=5000", "zoom-wheel dy=-120 on div.pdf-scroll"]);
  });
  it("fires after the debounce delay", async () => {
    vi.useFakeTimers();
    const { tr, log } = await fresh();
    tr.onScroll({ target: el({ scrollTop: 1, scrollLeft: 2, scrollHeight: 3 }) });
    vi.advanceTimersByTime(299);
    expect(log.logEntries().filter((e) => e.src === "input")).toHaveLength(0);
    vi.advanceTimersByTime(2);
    expect(log.logEntries().filter((e) => e.src === "input")).toHaveLength(1);
  });
});

suite("recording off", () => {
  const trap = {
    get target(): never {
      throw new Error("handler touched the event while off");
    },
    get key(): never {
      throw new Error("handler touched the event while off");
    },
  } as never;

  async function run(level: "off" | "info") {
    const { tr, log, lines } = await fresh(level);
    const before = log.logEntries().length;
    for (const h of [
      tr.onClick, tr.onDblClick, tr.onContextMenu, tr.onAuxClick, tr.onPointerDown, tr.onPointerUp, tr.onDragStart, tr.onDrop,
      tr.onKeyDown, tr.onCompositionEnd, tr.onFocusIn, tr.onInput, tr.onChange, tr.onPaste, tr.onCopy, tr.onCut, tr.onScroll, tr.onWheel,
    ]) {
      expect(() => h(trap)).not.toThrow();
    }
    tr.onResize();
    tr.onSelectionChange();
    tr.onPageEvent("window blur");
    expect(lines()).toEqual([]);
    expect(log.logEntries().length).toBe(before);
  }
  it("does nothing when not recording", async () => {
    await run("off");
  });
  it("does nothing below the Verbose level", async () => {
    await run("info");
  });
  it("installTrace is a safe no-op outside a browser", async () => {
    const { tr } = await fresh();
    expect(() => {
      tr.installTrace();
      tr.installTrace();
    }).not.toThrow();
  });
});

suite("label allowlist (real isUiString)", () => {
  it("labels only with strings the app rendered through t() without placeholders", async () => {
    const { tr } = await fresh();
    const i18n = await import("../src/app/i18n");
    tr.setLabelAllowlistForTests(i18n.isUiString);
    // A button in a container the region list does not know (e.g. an AI quote or a rematch candidate).
    const quote = el({ attrs: { class: "ai-quote" } });
    const leak = el({ tag: "button", text: SECRET, attrs: { title: SECRET }, parent: quote });
    expect(tr.describe(leak)).not.toContain(SECRET);
    const copy = el({ tag: "button", text: "Copy", attrs: { "data-testid": "x" } });
    expect(tr.describe(copy)).not.toContain('"Copy"');
    i18n.t("debug.copy", "Copy");
    expect(tr.describe(copy)).toContain('"Copy"');
    // With placeholders the result is never allowed (it may carry a file name).
    i18n.t("export.saved", "Saved {name}", { name: SECRET });
    const saved = el({ tag: "button", text: `Saved ${SECRET}` });
    expect(tr.describe(saved)).not.toContain(SECRET);
  });
});
