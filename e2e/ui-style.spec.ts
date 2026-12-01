// UI styles (docs/DESIGN.md "UI styles"): <html data-style> follows the Settings tiles, persists across reloads and
// stays independent of theme, accent and high contrast.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openSettingsDialog } from "./c1-helpers";

const html = (page: Page) => page.locator("html");
const css = (page: Page, sel: string, prop: "backgroundColor" | "borderRadius") => page.locator(sel).first().evaluate((el, p) => getComputedStyle(el)[p as "backgroundColor"], prop);
const themeColor = (page: Page) => page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute("content"));

test.use({ colorScheme: "light" });

async function openSettings(page: Page) {
  // The empty-state bar has no gear any more (menubar File ▸ Settings…).
  await openSettingsDialog(page);
  return page.getByRole("dialog", { name: "Settings" });
}

test("style tiles switch data-style, persist across reload and recolour the toolbar", async ({ page }) => {
  await page.goto("./");
  await expect(html(page)).toHaveAttribute("data-style", "professional");
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(46, 51, 58)"); // dark Professional bar
  await expect.poll(() => themeColor(page)).toBe("#262a30"); // Professional menubar (82% toolbar, 18% black)
  const dlg = await openSettings(page);
  await expect(dlg.getByTestId("settings-style-professional")).toBeChecked();
  await dlg.getByTestId("settings-style-fancy").check();
  await expect(html(page)).toHaveAttribute("data-style", "fancy");
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(236, 236, 239)"); // light Fancy bar
  await expect.poll(() => themeColor(page)).toBe("#f6f6f8"); // Fancy menubar (title bar + menubar read as one band)
  await dlg.getByTestId("settings-style-minimal").check();
  await expect(html(page)).toHaveAttribute("data-style", "minimal");
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(255, 255, 255)"); // no band
  await expect.poll(async () => (await themeColor(page))?.replace(/^#fff$/, "#ffffff")).toBe("#ffffff");
  await dlg.getByRole("button", { name: "Close" }).click();

  await page.reload();
  await expect(html(page)).toHaveAttribute("data-style", "minimal");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}"))).toMatchObject({ uiStyle: "minimal" });
  const dlg2 = await openSettings(page);
  await expect(dlg2.getByTestId("settings-style-minimal")).toBeChecked();
});

test("style combines with the dark theme and accent", async ({ page }) => {
  await page.goto("./");
  const dlg = await openSettings(page);
  await dlg.getByTestId("settings-style-fancy").check();
  await dlg.getByTestId("set-theme-dark").check();
  await dlg.getByTestId("set-accent-green").check();
  await expect(html(page)).toHaveAttribute("data-style", "fancy");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(html(page)).toHaveAttribute("data-accent", "green");
  expect(await css(page, "body", "backgroundColor")).toBe("rgb(22, 22, 24)"); // Fancy graphite
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(45, 45, 48)");
  await dlg.getByTestId("settings-style-minimal").check();
  expect(await css(page, "body", "backgroundColor")).toBe("rgb(25, 25, 25)"); // Minimal near-black
  await dlg.getByTestId("settings-style-professional").check();
  expect(await css(page, "body", "backgroundColor")).toBe("rgb(20, 22, 25)");
});

test("system theme follows the OS in every style", async ({ browser }) => {
  const ctx = await browser.newContext({ colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("pdf-reviewer:settings", JSON.stringify({ uiStyle: "minimal", theme: "system" })));
  await page.goto("./");
  await expect(html(page)).toHaveAttribute("data-style", "minimal");
  expect(await css(page, "body", "backgroundColor")).toBe("rgb(25, 25, 25)");
  await ctx.close();
});

test("high contrast still wins over the style", async ({ page }) => {
  await page.goto("./");
  const dlg = await openSettings(page);
  await dlg.getByTestId("settings-style-fancy").check();
  await dlg.getByTestId("set-theme-light").check();
  await dlg.getByTestId("set-contrast").check();
  await expect(html(page)).toHaveAttribute("data-contrast", "high");
  await expect(html(page)).toHaveAttribute("data-style", "fancy");
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(0, 0, 0)");
  await dlg.getByTestId("settings-style-minimal").check();
  expect(await css(page, ".pane-bar", "backgroundColor")).toBe("rgb(0, 0, 0)");
  await dlg.getByTestId("set-theme-dark").check();
  expect(await css(page, "body", "backgroundColor")).toBe("rgb(0, 0, 0)");
});
