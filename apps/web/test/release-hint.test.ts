// Release hint for windows opened by another window (src/pwa/releaseHint.ts, §12.3).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REL_PARAM, reloadIntoRelease, runningReleaseId, stripReleaseHint, withReleaseHint } from "../src/pwa/releaseHint";

const ID = "1.2.0+abc123";

function setup(href: string, metas: Record<string, string> = { "app-version": "1.2.0", "app-build": "abc123" }) {
  const loc = new URL(href);
  const store = new Map<string, string>();
  const replaced: string[] = [];
  const location = {
    get href() {
      return loc.href;
    },
    get origin() {
      return loc.origin;
    },
    replace: (u: string) => replaced.push(u),
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", {
    querySelector: (sel: string) => {
      const name = /name="([^"]+)"/.exec(sel)?.[1] ?? "";
      return name in metas ? { content: metas[name] } : null;
    },
  });
  vi.stubGlobal("history", {
    state: null,
    replaceState: (_s: unknown, _t: string, u: string) => {
      const next = new URL(u, loc.href);
      loc.href = next.href;
    },
  });
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  return { loc, store, replaced };
}

describe("release hint", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("knows the running release; none in the dev server", () => {
    setup("https://h/pdf-reviewer/");
    expect(runningReleaseId()).toBe(ID);
    setup("https://h/pdf-reviewer/", { "app-version": "0.0.0", "app-build": "__APP_BUILD__" });
    expect(runningReleaseId()).toBeNull();
  });

  it("adds the hint to popup URLs and keeps their own parameters", () => {
    setup("https://h/pdf-reviewer/");
    const u = new URL(withReleaseHint("/pdf-reviewer/?pane=notes&session=abcdefgh-1"), "https://h");
    expect(u.pathname).toBe("/pdf-reviewer/");
    expect(u.searchParams.get("pane")).toBe("notes");
    expect(u.searchParams.get("session")).toBe("abcdefgh-1");
    expect(u.searchParams.get(REL_PARAM)).toBe(ID);
    // Dev server: unchanged.
    setup("https://h/pdf-reviewer/", {});
    expect(withReleaseHint("/pdf-reviewer/?view=full")).toBe("/pdf-reviewer/?view=full");
  });

  it("strips the hint from the address bar after start", () => {
    const { loc } = setup(`https://h/pdf-reviewer/?pane=pdf&session=abcdefgh-1&${REL_PARAM}=${encodeURIComponent(ID)}`);
    stripReleaseHint();
    expect(loc.searchParams.has(REL_PARAM)).toBe(false);
    expect(loc.searchParams.get("pane")).toBe("pdf");
  });

  it("reloads into another release at most once per target", () => {
    const { replaced, store } = setup("https://h/pdf-reviewer/?pane=notes&session=abcdefgh-1");
    expect(reloadIntoRelease(ID)).toBe(false); // already there
    expect(reloadIntoRelease("1.3.0+def")).toBe(true);
    expect(new URL(replaced[0]!, "https://h").searchParams.get(REL_PARAM)).toBe("1.3.0+def");
    expect(new URL(replaced[0]!, "https://h").searchParams.get("pane")).toBe("notes");
    // The worker could not serve it (we are still here): no reload loop.
    expect(reloadIntoRelease("1.3.0+def")).toBe(false);
    expect(replaced).toHaveLength(1);
    expect(store.get("pdf-reviewer:release-reload")).toBe("1.3.0+def");
  });

  it("arriving on the hinted release clears the reload guard; a wrong arrival keeps it", () => {
    const ok = setup(`https://h/pdf-reviewer/?${REL_PARAM}=${encodeURIComponent(ID)}`);
    ok.store.set("pdf-reviewer:release-reload", ID);
    stripReleaseHint();
    expect(ok.store.has("pdf-reviewer:release-reload")).toBe(false);
    const wrong = setup(`https://h/pdf-reviewer/?${REL_PARAM}=${encodeURIComponent("9.9.9+zzz")}`);
    wrong.store.set("pdf-reviewer:release-reload", "9.9.9+zzz");
    stripReleaseHint();
    expect(wrong.store.get("pdf-reviewer:release-reload")).toBe("9.9.9+zzz");
  });
});
