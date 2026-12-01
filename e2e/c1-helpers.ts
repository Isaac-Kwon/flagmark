// Shared helpers for the C1 acceptance specs.
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

export const FIX = (name: string) => resolve(import.meta.dirname, "../fixtures", name);

/** Open a fixture PDF through the real "Open a PDF" button and wait until its text layer exists. */
export async function openFixture(page: Page, name: string, opts: { goto?: boolean; text?: boolean } = {}) {
  if (opts.goto !== false) await page.goto("./");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Open a PDF/ }).click();
  await (await chooser).setFiles(FIX(name));
  await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
  if (opts.text !== false) await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
}

/** Page number shown in the Notes header ("2p / 5"). */
export const notesPageLabel = (page: Page) => page.locator(".notes-page");
/** The PDF toolbar page input. */
export const pdfPageInput = (page: Page) => page.locator("input.prPageInput");
