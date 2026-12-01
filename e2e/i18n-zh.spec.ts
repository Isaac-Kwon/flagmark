// Simplified Chinese UI: browser language zh-CN picks zh, strings load, <html lang> and the CJK font stack follow.
import { test, expect } from "./fixtures";
import { runMenu } from "./c1-helpers";

test.use({ locale: "zh-CN" });

test("zh-CN browser gets the Simplified Chinese UI with a Chinese font stack", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh");
  const font = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-ui"));
  expect(font.indexOf("PingFang SC")).toBeGreaterThan(-1);
  expect(font.indexOf("PingFang SC")).toBeLessThan(font.indexOf("Pretendard"));

  await runMenu(page, "help", "help.about");
  const dlg = page.getByRole("dialog", { name: "关于 PDF Reviewer" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId("lang-select")).toHaveValue("zh");
  await expect(dlg.locator('option[value="zh"]')).toHaveText("简体中文");
});
