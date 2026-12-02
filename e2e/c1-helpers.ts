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
  // (the overall comment editor, when shown, is also a textarea.notes-editor)
  await expect(page.locator("textarea.notes-editor:not(.notes-overall__editor)")).toBeVisible({ timeout: 20_000 });
  if (opts.text !== false) await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
}

/** Page number shown in the Notes header ("2p / 5"). */
export const notesPageLabel = (page: Page) => page.locator(".notes-page");
/** The PDF toolbar page input. */
export const pdfPageInput = (page: Page) => page.locator("input.prPageInput");

/**
 * Run a menubar command by ids: `runMenu(page, "file", "file.settings")`, submenus by their key:
 * `runMenu(page, "view", "sub:view.theme", "view.theme.dark")` (ids: src/menu/*.ts, notes/menu.ts, pdf/menu.ts).
 */
export async function runMenu(page: Page, menu: string, ...items: string[]) {
  await page.locator(`.menubar-item[data-menu="${menu}"]`).click();
  for (const [i, id] of items.entries()) {
    const item = page.locator(`.menu [data-cmd="${id}"]`);
    if (i < items.length - 1) await item.hover();
    else await item.click();
  }
}

/** Settings dialog through File ▸ Settings… (the empty-state bar no longer has a gear). */
export async function openSettingsDialog(page: Page) {
  await runMenu(page, "file", "file.settings");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
}

/**
 * Exact text of the open Full view dialog (§8). It opens Formatted by default (Settings ▸ Full view opens in); this
 * switches that view to Markdown (local to the view) and joins its section blocks, which tile the output text.
 */
export async function fullViewText(page: Page): Promise<string> {
  const fv = page.locator('[data-testid="fullview"][data-variant="dialog"]');
  await expect(fv).toBeVisible();
  if ((await fv.getAttribute("data-mode")) === "formatted") await fv.getByTestId("fullview-mode").click();
  await expect(fv).toHaveAttribute("data-mode", "markdown");
  return fv.locator(".fv-text").evaluateAll((els) => els.map((e) => e.textContent ?? "").join(""));
}
