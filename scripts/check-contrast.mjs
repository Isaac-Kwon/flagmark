// WCAG contrast check of the key design-token pairs (docs/DESIGN.md), resolved in the real build for every
// UI style x theme x accent x contrast combination. Text pairs need >= 4.5:1, UI pairs (focus ring, field outline) >= 3:1.
// Usage: npm run build && npm run preview   (then, in another shell)   node scripts/check-contrast.mjs
import { chromium } from "@playwright/test";
const BASE = "http://localhost:4173/pdf-reviewer/";
const TEXT = [
  ["--text", "--surface"], ["--text", "--surface-2"], ["--text", "--bg"], ["--text-muted", "--surface"], ["--text-muted", "--surface-2"],
  ["--toolbar-fg", "--toolbar-bg"], ["--toolbar-fg-muted", "--toolbar-bg"], ["--toolbar-fg", "--toolbar-field-bg"], ["--toolbar-fg-muted", "--toolbar-field-bg"],
  ["--accent-fg", "--accent"], ["--accent-fg", "--accent-hover"], ["--accent-text", "--surface"], ["--accent-text", "--surface-2"], ["--accent-text", "--accent-soft"],
  ["--danger-text", "--surface"], ["--danger-text", "--danger-soft"], ["--warn-text", "--surface"], ["--warn-text", "--warn-soft"], ["--text", "--warn-soft"], ["--text", "--accent-soft"],
  ["--success-text", "--surface"], ["--toast-fg", "--toast-bg"], ["--text", "--quote-card-bg"], ["--text-muted", "--quote-card-bg"],
  ["--text", "--surface-3"], ["--text-muted", "--surface-3"], ["--toolbar-fg", "--accent-toolbar"], ["--text", "--accent-soft-strong"],
  // UI style tokens (undefined tokens are skipped): segmented control, menubar and menus.
  ["--seg-on-fg", "--seg-on-bg"], ["--menubar-fg", "--menubar-bg"], ["--menubar-fg-muted", "--menubar-bg"], ["--menu-fg", "--menu-bg"],
  ["--menu-fg-muted", "--menu-bg"], ["--menu-hover-fg", "--menu-hover-bg"],
];
// Evaluated inside a .tb element (which re-points --focus / --accent-text for the bar).
const TB_TEXT = [["--accent-text", "--toolbar-bg"]];
const TB_UI = [["--focus", "--toolbar-bg"], ["--focus", "--toolbar-field-bg"], ["--accent-text", "--toolbar-field-bg"]];
const UI = [["--focus", "--surface"], ["--focus", "--surface-2"], ["--border-control", "--surface"], ["--border-control", "--surface-2"], ["--toolbar-field-border", "--toolbar-bg"]];
const modes = [
  { name: "light", scheme: "light", s: { theme: "light" } },
  { name: "dark", scheme: "dark", s: { theme: "dark" } },
  { name: "system-dark", scheme: "dark", s: { theme: "system" } },
  { name: "hc-light", scheme: "light", s: { theme: "light", highContrast: true } },
  { name: "hc-dark", scheme: "dark", s: { theme: "dark", highContrast: true } },
];
const styles = ["professional", "fancy", "minimal"];
const accents = ["blue", "green", "purple", "orange", "rose", "gray"];
const browser = await chromium.launch();
let fails = 0;
for (const st of styles) for (const m of modes) {
  for (const a of m.name.startsWith("hc") ? ["blue"] : accents) {
    const ctx = await browser.newContext({ colorScheme: m.scheme });
    await ctx.addInitScript((s) => localStorage.setItem("pdf-reviewer:settings", JSON.stringify(s)), { ...m.s, accent: a, uiStyle: st, onboardingDone: true });
    const page = await ctx.newPage();
    await page.goto(BASE);
    await page.waitForFunction((x) => document.documentElement.dataset.style === x, st);
    const res = await page.evaluate(([TEXT, UI, TB_TEXT, TB_UI]) => {
      const probe = document.createElement("i");
      document.body.append(probe);
      const cvs = document.createElement("canvas");
      cvs.width = cvs.height = 1;
      const g = cvs.getContext("2d", { willReadFrequently: true });
      const rgba = (v, under) => {
        probe.style.color = `var(${v})`;
        const css = getComputedStyle(probe).color;
        g.clearRect(0, 0, 1, 1);
        if (under) { g.fillStyle = `rgb(${under.join(",")})`; g.fillRect(0, 0, 1, 1); }
        g.fillStyle = css; g.fillRect(0, 0, 1, 1);
        return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const lum = (c) => { const [r, gg, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gg + 0.0722 * b; };
      const ratio = (f, b) => { const [l1, l2] = [lum(f), lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); };
      const surf = rgba("--surface", [255, 255, 255]);
      const rootCs = getComputedStyle(document.documentElement);
      const defined = (v) => rootCs.getPropertyValue(v).trim() !== "";
      const run = (pairs) => pairs.filter(([f, b]) => defined(f) && defined(b)).map(([f, b]) => { const bg = rgba(b, surf); return [f, b, ratio(rgba(f, bg), bg)]; });
      const out = { text: run(TEXT), ui: run(UI) };
      const tb = document.createElement("div");
      tb.className = "tb";
      tb.style.cssText = "position:absolute;visibility:hidden";
      document.body.append(tb);
      tb.append(probe);
      out.text.push(...run(TB_TEXT).map((r) => [r[0] + " (in .tb)", r[1], r[2]]));
      out.ui.push(...run(TB_UI).map((r) => [r[0] + " (in .tb)", r[1], r[2]]));
      return out;
    }, [TEXT, UI, TB_TEXT, TB_UI]);
    const bad = [...res.text.filter((r) => r[2] < 4.5), ...res.ui.filter((r) => r[2] < 3)];
    fails += bad.length;
    const fmt = (r) => `${r[0]} on ${r[1]}: ${r[2].toFixed(2)}`;
    console.log(`${st}/${m.name}/${a}: ${bad.length ? "FAIL " + bad.map(fmt).join("; ") : "ok"}`);
    if (a === "blue") console.log("   " + res.text.map(fmt).join("\n   "));
    await ctx.close();
  }
}
await browser.close();
console.log(fails ? `${fails} failing pairs` : "all pairs pass (text >= 4.5, UI >= 3)");
process.exitCode = fails ? 1 : 0;
