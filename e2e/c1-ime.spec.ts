// C1 item 3 (§6): PageDown during an IME composition keeps the text exactly once, switches the notes page and the PDF.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { notesPageLabel, openFixture, pdfPageInput } from "./c1-helpers";

/**
 * Simulates a composition: compositionstart, a composing input event, PageDown (isComposing) and,
 * when `endAfterMs` is set, compositionend after that delay. Synthetic events are used because
 * Playwright cannot drive a real IME.
 */
async function composeAndPageDown(page: Page, text: string, endAfterMs: number | null) {
  await page.locator("textarea.notes-editor").evaluate(
    (ta: HTMLTextAreaElement, args: { text: string; endAfterMs: number | null }) => {
      ta.focus();
      ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      ta.value = args.text;
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", data: args.text, isComposing: true }));
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", code: "PageDown", isComposing: true, bubbles: true, cancelable: true }));
      if (args.endAfterMs !== null) {
        setTimeout(() => ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: args.text })), args.endAfterMs);
      }
    },
    { text, endAfterMs },
  );
}

for (const [label, endAfterMs] of [
  ["compositionend after 100 ms", 100],
  ["no compositionend (300 ms forced commit)", null],
] as const) {
  test(`IME PageDown: ${label}`, async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await composeAndPageDown(page, "안녕하세요", endAfterMs);

    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await expect(pdfPageInput(page)).toHaveValue("2");
    await expect(page.locator("textarea.notes-editor")).toHaveValue("");

    // The composed text was stored once on page 1.
    await page.keyboard.press("PageUp");
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    await expect(page.locator("textarea.notes-editor")).toHaveValue("안녕하세요");
    await expect(pdfPageInput(page)).toHaveValue("1");

    // And it is part of the export exactly once.
    await page.getByRole("button", { name: /Full view/i }).click();
    const full = await page.locator("textarea.dlg-fulltext").inputValue();
    expect(full.split("안녕하세요").length - 1).toBe(1);
  });
}
