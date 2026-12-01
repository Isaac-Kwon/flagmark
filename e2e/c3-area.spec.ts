// C3 area selection (§4.6, §11 C3 item 14).
import { resolve } from "node:path";
import { devices, type Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const KO = resolve(import.meta.dirname, "../fixtures/ko-xelatex.pdf");
const SCAN = resolve(import.meta.dirname, "../fixtures/scan-notext.pdf");

async function open(page: Page, file: string, text = true) {
  await page.goto("./");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Open a PDF/ }).click();
  await (await chooser).setFiles(file);
  if (text) await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  else await expect(page.locator('.page[data-page-number="1"] canvas').first()).toBeAttached({ timeout: 20_000 });
}

/** Viewport rect (x spans the page's text area) of line `n` on page 1, from the line-number overlay. */
async function lineRect(page: Page, n: number) {
  return page.evaluate((num) => {
    const pg = document.querySelector('.page[data-page-number="1"]')!.getBoundingClientRect();
    const sp = [...document.querySelectorAll<HTMLElement>('.page[data-page-number="1"] .prLineNums span')].find((s) => s.textContent === String(num));
    if (!sp) return null;
    const b = sp.getBoundingClientRect();
    return { x: pg.left + pg.width * 0.1, y: b.top, w: pg.width * 0.8, h: b.height };
  }, n);
}

async function drag(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
  await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up();
}

test("area box around a paragraph line: line range, percent head, text; mode auto-off", async ({ page }) => {
  await open(page, KO);
  const btn = page.getByTestId("area-mode");
  await expect(btn).toBeEnabled();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("area-layer")).toHaveCount(0);

  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  const r = (await lineRect(page, 5))!;
  expect(r).not.toBeNull();
  await drag(page, r.x, r.y + r.h * 0.2, r.x + r.w, r.y + r.h * 0.8);

  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/^line 5 · area \d+,\d+,\d+,\d+\n```\n이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다\. 본 보고서는 한국어와 영어가 섞인 문장\n```\n/);
  const head = (await ta.inputValue()).split("\n")[0];
  const [x0, y0, x1, y1] = head.match(/area (\d+),(\d+),(\d+),(\d+)/)!.slice(1).map(Number);
  expect(x0).toBeLessThan(x1);
  expect(y0).toBeLessThan(y1);
  expect(x1).toBeLessThanOrEqual(100);

  // Mode turned itself off.
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("area-layer")).toHaveCount(0);
});

test("Esc cancels and A toggles the mode", async ({ page }) => {
  await open(page, KO);
  const btn = page.getByTestId("area-mode");
  await expect(btn).toBeEnabled();
  await page.locator(".prPdf__container").focus();
  await page.keyboard.press("a");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Alt+a");
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  // Typing "a" in the notes editor must not toggle the mode.
  await page.keyboard.press("Escape");
  await page.locator("textarea.notes-editor").click();
  await page.keyboard.type("a");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("textarea.notes-editor")).toHaveValue("a");
});

test("text-less page: area + empty fence, Quote button hidden", async ({ page }) => {
  await open(page, SCAN, false);
  await expect(page.getByText(/no text/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Quote/ })).toHaveCount(0);
  await page.getByTestId("area-mode").click();
  const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
  await drag(page, box.x + box.width * 0.1, box.y + box.height * 0.4, box.x + box.width * 0.9, box.y + box.height * 0.6);
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/^area (\d+),(\d+),(\d+),(\d+)\n```\n```\n/);
  const m = (await ta.inputValue()).match(/^area (\d+),(\d+),(\d+),(\d+)/)!.slice(1).map(Number);
  expect(Math.abs(m[0] - 10)).toBeLessThanOrEqual(2);
  expect(Math.abs(m[1] - 40)).toBeLessThanOrEqual(2);
  expect(Math.abs(m[2] - 90)).toBeLessThanOrEqual(2);
  expect(Math.abs(m[3] - 60)).toBeLessThanOrEqual(2);
});

// iPhone: an icon-only area button floats over the PDF; a drag on the page quotes the area.
const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 13"];
test.describe("iPhone", () => {
  test.use({ ...iphone });
  test("floating area button quotes a dragged area", async ({ page }) => {
    await open(page, KO);
    const btn = page.locator(".prAreaBar").getByTestId("area-mode");
    await expect(btn).toBeVisible();
    await expect(btn).toBeEnabled();
    await btn.click();
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    const box = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
    await drag(page, box.x + box.width * 0.1, box.y + box.height * 0.15, box.x + box.width * 0.9, box.y + box.height * 0.3);
    await expect(page.locator("textarea.notes-editor")).toHaveValue(/area \d+,\d+,\d+,\d+\n```\n\S/);
    await expect(btn).toHaveAttribute("aria-pressed", "false");
  });
});
