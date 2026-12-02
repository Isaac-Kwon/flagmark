// Notes pane Delete button (trash icon in the footer, also Edit ▸ Delete notes…): this page only, all pages (the
// overall comment stays), or all pages and the overall comment. Cancel keeps everything.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { notesPageLabel, openFixture, runMenu } from "./c1-helpers";

const pageEd = (page: Page) => page.locator("textarea.notes-editor:not(.notes-overall__editor)");
const overallEd = (page: Page) => page.getByTestId("notes-overall-editor");
const deleteBtn = (page: Page) => page.getByTestId("notes-delete");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Delete notes?" });

/** Notes on pages 1 and 2 and an overall comment; ends on page 2. */
async function fill(page: Page) {
  await openFixture(page, "ko-xelatex.pdf", { text: false });
  await expect(deleteBtn(page)).toBeDisabled();
  // Show the overall pane first: its editor loads the stored text when it mounts.
  await page.getByTestId("notes-overall-toggle").click();
  await expect(overallEd(page)).toBeVisible();
  await pageEd(page).fill("page one note");
  await page.keyboard.press("PageDown");
  await expect(notesPageLabel(page)).toContainText("2p");
  await pageEd(page).fill("page two note");
  await overallEd(page).fill("overall note");
  await expect(deleteBtn(page)).toBeEnabled();
}

async function goPage1(page: Page) {
  await pageEd(page).click();
  await page.keyboard.press("PageUp");
  await expect(notesPageLabel(page)).toContainText("1p");
}

test("this page only", async ({ page }) => {
  await fill(page);
  await deleteBtn(page).click();
  await dialog(page).getByRole("button", { name: "This page only (2p)" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(pageEd(page)).toHaveValue("");
  await expect(overallEd(page)).toHaveValue("overall note");
  await goPage1(page);
  await expect(pageEd(page)).toHaveValue("page one note");
});

test("all pages keeps the overall comment", async ({ page }) => {
  await fill(page);
  await deleteBtn(page).click();
  await dialog(page).getByRole("button", { name: "All pages", exact: true }).click();
  await expect(pageEd(page)).toHaveValue("");
  await expect(overallEd(page)).toHaveValue("overall note");
  await goPage1(page);
  await expect(pageEd(page)).toHaveValue("");
});

test("all pages and the overall comment (Edit menu); Cancel keeps everything", async ({ page }) => {
  await fill(page);
  await deleteBtn(page).click();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(pageEd(page)).toHaveValue("page two note");

  await runMenu(page, "edit", "edit.deleteNotes");
  await dialog(page).getByRole("button", { name: "All pages and the overall comment" }).click();
  await expect(pageEd(page)).toHaveValue("");
  await expect(overallEd(page)).toHaveValue("");
  await expect(deleteBtn(page)).toBeDisabled();
});
