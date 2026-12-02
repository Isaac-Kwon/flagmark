// Notes editing keys: Mod/Alt+1-9 insert review tags, Tab / Shift+Tab indent (Esc then Tab leaves), free quotes
// with ">" or "|" render as quotes in Formatted mode, Ctrl+Alt+Left / Right move between panes.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const mod = process.platform === "darwin" ? "Meta" : "Control";

test("tag shortcuts and Tab indentation in the plain editor", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await ta(page).click();
  await page.keyboard.type("fix");
  await page.keyboard.press(`${mod}+1`);
  await expect(ta(page)).toHaveValue("fix [Delete] ");
  await page.keyboard.press("Alt+3");
  await expect(ta(page)).toHaveValue("fix [Delete] [Question] ");

  // Tab: 2 spaces at the caret; on a list item the whole line nests; Shift+Tab outdents.
  await ta(page).fill("");
  await page.keyboard.type("a");
  await page.keyboard.press("Tab");
  await page.keyboard.type("b\n- item");
  await expect(ta(page)).toHaveValue("a  b\n- item");
  await page.keyboard.press("Tab");
  await expect(ta(page)).toHaveValue("a  b\n  - item");
  await page.keyboard.press("Shift+Tab");
  await expect(ta(page)).toHaveValue("a  b\n- item");
  await expect(ta(page)).toBeFocused();
  // Esc, then Tab: focus leaves the editor, text unchanged.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(ta(page)).not.toBeFocused();
  await expect(ta(page)).toHaveValue("a  b\n- item");
});

test("free quotes with > and | render as quotes; toolbar quote toggles >", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await ta(page).click();
  await page.keyboard.type("intro\nquoted one");
  await page.getByTestId("notes-format-toolbar").locator('[data-format="quote"]').click();
  await expect(ta(page)).toHaveValue("intro\n> quoted one");
  await ta(page).fill("> first\n> second\n\n| piped\n\n| a | b |\nend");

  await page.getByTestId("notes-pretty").click();
  const content = page.locator(".notes-cm .cm-content");
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await page.keyboard.press(`${mod}+End`);
  // ">" quote: two lines, markers hidden; "| piped" is a quote, the table row is not.
  await expect(content.locator(".cm-md-quote")).toHaveCount(3);
  await expect(content.locator(".cm-md-quote").first()).toHaveText("first");
  await expect(content.locator(".cm-md-quote").nth(2)).toHaveText("piped");
  await expect(content.locator(".cm-line", { hasText: "| a | b |" })).not.toHaveClass(/cm-md-quote/);
});

test("Ctrl+Alt+Left / Right move between the PDF and the notes", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await ta(page).click();
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect(page.locator(".prPdf__container")).toBeFocused();
  // No wrap-around at the left end.
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect(page.locator(".prPdf__container")).toBeFocused();
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect(ta(page)).toBeFocused();
  // Plain Ctrl+Left stays a word move inside the editor.
  await page.keyboard.type("one two");
  await page.keyboard.press("Control+ArrowLeft");
  await expect(ta(page)).toBeFocused();
  expect(await ta(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(4);
});
