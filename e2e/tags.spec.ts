// Review tags (Settings ▸ Tags): toolbar buttons insert "[label] ", the Formatted editor draws known tags as chips
// (brackets hidden) or coloured text, and edits in Settings apply immediately. The note text stays plain Markdown.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, openSettingsDialog } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");

test("toolbar inserts tags; formatted mode shows chips; settings add a custom tag", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const tags = page.getByTestId("notes-format-tags");
  await expect(tags.locator("[data-tag]")).toHaveCount(4);

  // Plain mode: the button inserts the text with a separating space.
  await ta(page).click();
  await page.keyboard.type("fix");
  await tags.locator('[data-tag="Delete"]').click();
  await expect(ta(page)).toHaveValue("fix [Delete] ");
  await expect(ta(page)).toBeFocused();

  // Formatted mode: the tag renders as a chip; the caret elsewhere keeps it rendered.
  await page.getByTestId("notes-pretty").click();
  const content = page.locator(".notes-cm .cm-content");
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n[question] why?");
  const chip = content.locator(".cm-md-tag--chip");
  await expect(chip).toHaveText(["Delete", "question"]);
  // Caret on the tag: it shows "[question]" raw but still coloured.
  await page.keyboard.press("Home");
  await expect(chip).toHaveText(["Delete"]);
  await expect(content.locator(".cm-md-tag:not(.cm-md-tag--chip)")).toHaveText("[question]");

  // Settings: add a custom tag; the editor picks it up without a reload.
  await openSettingsDialog(page);
  await page.getByTestId("set-tag-add").click();
  const label = page.getByTestId("set-tag-label").last();
  await label.fill("Typo");
  await page.getByTestId("set-tag-style").last().selectOption("text");
  await page.keyboard.press("Escape");
  await expect(tags.locator('[data-tag="Typo"]')).toBeVisible();
  await content.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n[Typo] here\nend");
  await expect(content.locator(".cm-md-tag", { hasText: "[Typo]" })).toBeVisible();

  // Highlighting off: no tag decorations, the text is untouched.
  await openSettingsDialog(page);
  await page.getByTestId("set-tags-on").uncheck();
  await page.keyboard.press("Escape");
  await expect(content.locator(".cm-md-tag")).toHaveCount(0);
  await expect(content).toContainText("fix [Delete]");
});
