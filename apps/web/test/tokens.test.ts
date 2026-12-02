// Design tokens (docs/DESIGN.md): the dark and high-contrast-dark blocks exist twice in tokens.css (explicit
// [data-theme="dark"] and the prefers-color-scheme media query for "system"); the copies must not drift.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENTS, THEME_MODES, UI_STYLES } from "../src/settings/schema";

const read = (f: string) => readFileSync(resolve(import.meta.dirname, "../src/app", f), "utf8");
const css = read("tokens.css");

/** Declarations of the first rule whose selector is exactly `selector` (whitespace-normalised). */
function block(selector: string, src = css): string[] {
  const i = src.indexOf(`${selector} {`);
  if (i < 0) throw new Error(`no rule for ${selector}`);
  const start = src.indexOf("{", i) + 1;
  const end = src.indexOf("}", start);
  return src
    .slice(start, end)
    .split(";")
    .map((d) => d.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const names = (decls: string[]) => decls.map((d) => d.split(":")[0].trim());

describe("design tokens", () => {
  it("dark theme: explicit and system blocks are identical", () => {
    expect(block(':root:not([data-theme="light"])')).toEqual(block(':root[data-theme="dark"]'));
  });
  it("high contrast dark: explicit and system blocks are identical", () => {
    expect(block(':root[data-contrast="high"]:not([data-theme="light"])')).toEqual(block(':root[data-contrast="high"][data-theme="dark"]'));
  });
  it("high contrast dark overrides every colour that high contrast light sets", () => {
    // sizes, not colours: dark inherits them from the shared high-contrast rule
    const light = names(block(':root[data-contrast="high"]')).filter((n) => !["--border-w", "--focus-w", "--control-hc"].includes(n));
    const dark = new Set(names(block(':root[data-contrast="high"][data-theme="dark"]')));
    expect(light.filter((n) => !dark.has(n))).toEqual([]);
  });
  it("every accent preset except the default has a rule with all four shades", () => {
    for (const a of ACCENTS.filter((x) => x !== "blue")) {
      expect(names(block(`:root[data-accent="${a}"]`)).sort()).toEqual(["--accent-on-dark", "--accent-on-light", "--accent-solid", "--accent-solid-hover"]);
    }
  });
  it("theme modes are system, light and dark", () => {
    expect([...THEME_MODES]).toEqual(["system", "light", "dark"]);
  });
  it("ui styles: the dark colour blocks (explicit + system) are identical, and the styles are professional, fancy, minimal", () => {
    expect([...UI_STYLES]).toEqual(["professional", "fancy", "minimal"]);
    for (const st of UI_STYLES.filter((x) => x !== "professional")) {
      const src = read(`styles/${st}.css`);
      const explicit = block(`:root[data-style="${st}"][data-theme="dark"]:not([data-contrast="high"])`, src);
      expect(block(`:root[data-style="${st}"]:not([data-theme="light"]):not([data-contrast="high"])`, src)).toEqual(explicit);
      // every colour the light block sets is also set (or deliberately left to tokens.css) in dark: same token names.
      const light = names(block(`:root[data-style="${st}"]:not([data-contrast="high"])`, src));
      const dark = new Set(names(explicit));
      expect(light.filter((n) => !dark.has(n))).toEqual([]);
    }
  });
});
