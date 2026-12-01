// Markdown formatting in the notes editor: toolbar above the editor, Mod+B / I / E shortcuts, one undo per
// command, and the semi-WYSIWYG formatted mode (only the element under the caret shows its markers).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const mod = process.platform === "darwin" ? "Meta" : "Control";

test("plain mode: shortcuts and toolbar wrap / unwrap, one undo each", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const bar = page.getByTestId("notes-format-toolbar");
  await expect(bar).toBeVisible();

  await ta(page).click();
  await page.keyboard.type("say hello there");
  // Select "hello" and make it bold with the shortcut.
  await ta(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 9));
  await page.keyboard.press(`${mod}+b`);
  await expect(ta(page)).toHaveValue("say **hello** there");
  await expect(bar.locator('[data-format="bold"]')).toHaveAttribute("aria-pressed", "true");
  // Same shortcut again unwraps (selection kept on the word).
  await page.keyboard.press(`${mod}+b`);
  await expect(ta(page)).toHaveValue("say hello there");

  // Toolbar: italic keeps the editor focused and the selection.
  await bar.locator('[data-format="italic"]').click();
  await expect(ta(page)).toHaveValue("say *hello* there");
  await expect(ta(page)).toBeFocused();
  await page.keyboard.press(`${mod}+z`);
  await expect(ta(page)).toHaveValue("say hello there");

  // Inline code and a bulleted list.
  await page.keyboard.press(`${mod}+e`);
  await expect(ta(page)).toHaveValue("say `hello` there");
  await bar.locator('[data-format="bullet"]').click();
  await expect(ta(page)).toHaveValue("- say `hello` there");
});

test("formatted mode: same edits, markers shown only for the span under the caret", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await page.getByTestId("notes-pretty").click();
  const content = page.locator(".notes-cm .cm-content");
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await page.keyboard.type("aa bb cc");
  // Select "bb" (shift+arrows from the end: " cc" then 2 more).
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press(`${mod}+b`);
  await page.keyboard.press("End");
  await page.keyboard.type(" *dd*");
  // Caret is at the end, touching *dd*: that one is raw, **bb** is rendered (markers hidden).
  await expect(content.locator(".cm-md-strong")).toHaveText("bb");
  await expect(content.locator(".cm-md-em")).toHaveCount(0);
  await expect(content).toContainText("aa bb cc *dd*");
  // Move into "aa": both spans render.
  await page.keyboard.press("Home");
  await expect(content.locator(".cm-md-em")).toHaveText("dd");
  await expect(content).toContainText("aa bb cc dd");
  // Back to plain Markdown mode: the text is the Markdown.
  await page.getByTestId("notes-pretty").click();
  await expect(ta(page)).toHaveValue("aa **bb** cc *dd*");
});

for (const mode of ["plain", "formatted"] as const) {
  test(`Enter continues a list and an empty item ends it (${mode})`, async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    if (mode === "formatted") {
      await page.getByTestId("notes-pretty").click();
      await expect(page.locator(".notes-cm .cm-content")).toBeVisible({ timeout: 10_000 });
      await page.locator(".notes-cm .cm-content").click();
    } else await ta(page).click();
    await page.keyboard.type("- a");
    await page.keyboard.press("Enter");
    await page.keyboard.type("b");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("1. x");
    await page.keyboard.press("Enter");
    await page.keyboard.type("y");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("end");
    if (mode === "formatted") await page.getByTestId("notes-pretty").click();
    await expect(ta(page)).toHaveValue("- a\n- b\n1. x\n2. y\nend");
  });
}

test("checklist: toolbar adds a box, formatted mode shows a clickable checkbox, Mod+Enter toggles", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await ta(page).click();
  await page.keyboard.type("buy milk");
  await page.getByTestId("notes-format-toolbar").locator('[data-format="task"]').click();
  await expect(ta(page)).toHaveValue("- [ ] buy milk");
  await page.keyboard.press(`${mod}+Enter`);
  await expect(ta(page)).toHaveValue("- [x] buy milk");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("eggs");
  await expect(ta(page)).toHaveValue("- [x] buy milk\n- [ ] eggs");

  // Formatted mode: two checkboxes, the checked item is styled done; a click flips the box in the text.
  await page.getByTestId("notes-pretty").click();
  const content = page.locator(".notes-cm .cm-content");
  await expect(content).toBeVisible({ timeout: 10_000 });
  await page.locator(".notes-foot").click({ position: { x: 5, y: 5 } }); // blur: everything renders
  const boxes = content.locator(".cm-md-task input");
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0)).toBeChecked();
  await expect(content.locator(".cm-md-task-done")).toHaveText("buy milk");
  await boxes.nth(1).click();
  await expect(content.locator(".cm-md-task input:checked")).toHaveCount(2);
  await page.getByTestId("notes-pretty").click();
  await expect(ta(page)).toHaveValue("- [x] buy milk\n- [x] eggs");
});
