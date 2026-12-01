// Theme and accent (docs/DESIGN.md "Theme and accent"): settings radio group + swatches, toolbar quick toggle,
// <html data-theme / data-accent> switch without reload and persist across reloads.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, openSettingsDialog, runMenu } from "./c1-helpers";

const html = (page: Page) => page.locator("html");
const bodyBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.use({ colorScheme: "light" });

test("settings: theme and accent apply immediately and persist across reload", async ({ page }) => {
  await page.goto("./");
  await expect(html(page)).toHaveAttribute("data-theme", "system");
  await expect(html(page)).toHaveAttribute("data-accent", "blue");
  const lightBg = await bodyBg(page);

  await openSettingsDialog(page);
  const dlg = page.getByRole("dialog", { name: "Settings" });
  await dlg.getByTestId("set-theme-dark").check();
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  expect(await bodyBg(page)).not.toBe(lightBg);
  await dlg.getByTestId("set-accent-green").check();
  await expect(html(page)).toHaveAttribute("data-accent", "green");
  await dlg.getByRole("button", { name: "Close" }).click();

  await page.reload();
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(html(page)).toHaveAttribute("data-accent", "green");
  expect(await bodyBg(page)).not.toBe(lightBg);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}"));
  expect(stored).toMatchObject({ theme: "dark", accent: "green" });
});

test("View ▸ Theme on the open screen; the PDF toolbar toggle cycles system → light → dark", async ({ page }) => {
  await page.goto("./");
  // The open screen's bar has no app buttons any more: the theme is in the menubar.
  await runMenu(page, "view", "sub:view.theme", "view.theme.light");
  await expect(html(page)).toHaveAttribute("data-theme", "light");

  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  const pdfToggle = page.locator(".prPdf__toolbar").getByTestId("theme-toggle");
  await expect(pdfToggle).toHaveAttribute("aria-label", /Theme: Light/);
  await pdfToggle.click();
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expect(pdfToggle).toHaveAttribute("title", /Theme: Dark/);
  await pdfToggle.click();
  await expect(html(page)).toHaveAttribute("data-theme", "system");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-theme", "system");
});

test("high contrast stays an independent layer on top of the theme", async ({ page }) => {
  await page.goto("./");
  await runMenu(page, "view", "sub:view.theme", "view.theme.light");
  await openSettingsDialog(page);
  await page.getByTestId("set-contrast").check();
  await expect(html(page)).toHaveAttribute("data-contrast", "high");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await page.getByTestId("set-theme-dark").check();
  await expect(html(page)).toHaveAttribute("data-contrast", "high");
  // High contrast dark: black surfaces.
  expect(await bodyBg(page)).toBe("rgb(0, 0, 0)");
});
