// Menubar (§2.1, §6): registry-driven File / Edit / View / Go / Help, mouse and keyboard model, existing Alt
// shortcuts unaffected, iPhone ☰ sheet, no update button in any bar.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, openFixture, runMenu } from "./c1-helpers";

const title = (page: Page, id: string) => page.locator(`.menubar-item[data-menu="${id}"]`);
const item = (page: Page, id: string) => page.locator(`.menu [data-cmd="${id}"]`);
const focusedCmd = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.cmd ?? null);
const focusedMenu = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.menu ?? null);

test.describe("desktop menubar", () => {
  test("menus open by click, hover switches, outside click closes; shortcuts are shown", async ({ page }) => {
    await page.goto("./");
    const bar = page.getByRole("menubar");
    await expect(bar.getByRole("menuitem")).toHaveText(["File", "Edit", "View", "Go", "AI", "Help"]);
    await title(page, "file").click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(title(page, "file")).toHaveAttribute("aria-expanded", "true");
    await expect(item(page, "file.open")).toHaveText(/Open PDF…/);
    await expect(item(page, "file.save")).toHaveAttribute("aria-disabled", "true");
    await expect(item(page, "file.save").locator(".menu-shortcut")).toHaveText(/^(Ctrl|Cmd)\+S$/);
    await expect(item(page, "file.copy").locator(".menu-shortcut")).toHaveText(/^(Ctrl|Cmd)\+Shift\+E$/);
    // Hovering another title while a menu is open switches to it.
    await title(page, "go").hover();
    await expect(item(page, "go.page")).toBeVisible();
    await expect(item(page, "go.page").locator(".menu-shortcut")).toHaveText(/^(Alt|Option)\+G$/);
    await expect(item(page, "file.open")).toHaveCount(0);
    // Click outside closes.
    await page.mouse.click(600, 500);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("keyboard: F10 and Alt focus the bar, arrows move, Esc returns focus", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const ta = page.locator("textarea.notes-editor");
    await ta.focus();
    await page.keyboard.press("F10");
    await expect.poll(() => focusedMenu(page)).toBe("file");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => focusedMenu(page)).toBe("edit");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => focusedCmd(page)).toBe("edit.undo");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => focusedCmd(page)).toBe("edit.redo");
    // → on a plain item moves to the next menu.
    await page.keyboard.press("ArrowRight");
    await expect(title(page, "view")).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect.poll(() => focusedMenu(page)).toBe("view");
    await page.keyboard.press("Escape");
    await expect(ta).toBeFocused();

    // Alt pressed and released alone (Windows convention) — not on macOS, where Option types characters.
    const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
    if (!mac) {
      await page.keyboard.press("Alt");
      await expect.poll(() => focusedMenu(page)).toBe("file");
      await page.keyboard.press("Alt");
      await expect(ta).toBeFocused();
    }

    // Mouse-opened menu: Esc closes and puts focus back.
    await ta.focus();
    await title(page, "help").click();
    await expect(item(page, "help.about")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(ta).toBeFocused();
  });

  test("existing Alt shortcuts still work and do not activate the menubar", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await page.locator("textarea.notes-editor").focus();
    await page.keyboard.press("Alt+g");
    await expect(page.locator("input.prPageInput")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    expect(await focusedMenu(page)).toBeNull();
    // Alt+PageDown in the editor (next page with notes) still reaches the editor: no notes → status, bar untouched.
    await page.locator("textarea.notes-editor").focus();
    await page.keyboard.press("Alt+PageDown");
    expect(await focusedMenu(page)).toBeNull();
    await expect(page.locator("textarea.notes-editor")).toBeFocused();
  });

  test("File ▸ Open PDF… opens the file chooser", async ({ page }) => {
    await page.goto("./");
    const chooser = page.waitForEvent("filechooser");
    await runMenu(page, "file", "file.open");
    await (await chooser).setFiles(FIX("ko-xelatex.pdf"));
    await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
  });

  test("View ▸ Formatted / Markdown switch the editor (radio items)", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const toggle = page.getByTestId("notes-pretty");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await title(page, "view").click();
    await expect(item(page, "view.markdown")).toHaveAttribute("role", "menuitemradio");
    await expect(item(page, "view.markdown")).toHaveAttribute("aria-checked", "true");
    await item(page, "view.formatted").click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".notes-cm .cm-editor")).toBeVisible({ timeout: 10_000 });
    await title(page, "view").click();
    await expect(item(page, "view.formatted")).toHaveAttribute("aria-checked", "true");
    await item(page, "view.markdown").click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    // Checkbox item: Line numbers.
    await title(page, "view").click();
    const ln = item(page, "view.lineNumbers");
    await expect(ln).toHaveAttribute("role", "menuitemcheckbox");
    const before = await ln.getAttribute("aria-checked");
    await ln.click();
    await title(page, "view").click();
    await expect(ln).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
    await page.keyboard.press("Escape");
  });

  test("View ▸ Theme submenu sets data-theme (mouse and keyboard)", async ({ page }) => {
    await page.goto("./");
    const html = page.locator("html");
    await runMenu(page, "view", "sub:view.theme", "view.theme.dark");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await title(page, "view").click();
    await item(page, "sub:view.theme").hover();
    await expect(item(page, "view.theme.dark")).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape"); // closes the submenu
    await expect(item(page, "view.theme.dark")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // Keyboard: F10, → → (View), ↓ … to Theme, → opens it with the first item, ↓ to Light, Enter.
    await page.keyboard.press("F10");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => focusedMenu(page)).toBe("view");
    await page.keyboard.press("ArrowDown");
    for (let i = 0; i < 20 && (await focusedCmd(page)) !== "sub:view.theme"; i++) await page.keyboard.press("ArrowDown");
    expect(await focusedCmd(page)).toBe("sub:view.theme");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => focusedCmd(page)).toBe("view.theme.system");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(html).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("Help ▸ About and Help ▸ Check for updates… (update modal)", async ({ page }) => {
    await page.goto("./");
    await runMenu(page, "help", "help.about");
    const about = page.getByRole("dialog", { name: /About PDF Reviewer/ });
    await expect(about).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(about).toHaveCount(0);
    await runMenu(page, "help", "help.updates");
    // The update modal, not Settings: it checks right away and shows the answer.
    const modal = page.getByTestId("update-modal");
    await expect(modal).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
    await expect(modal.getByTestId("update-status")).not.toHaveAttribute("data-state", "checking");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  });

  test("Help ▸ LaTeX add-on… explains reviewable.sty and reviewable-merge", async ({ page }) => {
    await page.goto("./");
    await runMenu(page, "help", "help.latex");
    const dlg = page.getByRole("dialog", { name: "LaTeX add-on" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("\\usepackage{reviewable}");
    await expect(dlg).toContainText("npx reviewable-merge");
    await expect(dlg.getByTestId("latex-sty-zip")).toHaveAttribute("href", /\/latex\/latest\.zip$/);
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
  });

  test("Edit ▸ Quote selection quotes the PDF text selection", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await page.evaluate(() => {
      const span = document.querySelector('.page[data-page-number="1"] .textLayer [data-pr-item]')!;
      const r = document.createRange();
      r.selectNodeContents(span);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
    });
    await runMenu(page, "edit", "edit.quote");
    await expect(page.locator("textarea.notes-editor")).toHaveValue(/^line \d+\n```\n/);
  });

  test("no update button or badge in any bar while no update is known", async ({ page }) => {
    await page.goto("./");
    const bars = page.locator(".menubar, .tb, .pane-bar, .notes-foot");
    await expect(bars.first()).toBeVisible();
    await expect(page.locator("[data-testid=update-check], [data-testid=update-button], [data-testid=menubar-update], .update-btn, .update-check")).toHaveCount(0);
    await openFixture(page, "ko-xelatex.pdf", { goto: false });
    await expect(page.locator("[data-testid=update-check], [data-testid=update-button], [data-testid=menubar-update], .update-btn, .update-check")).toHaveCount(0);
    await expect(page.getByText(/latest version/)).toHaveCount(0);
  });
});

test.describe("iPhone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the menubar collapses into one ☰ button with the same commands", async ({ page }) => {
    await page.goto("./");
    await expect(page.getByRole("menubar")).toHaveCount(0);
    const btn = page.getByTestId("menu-button");
    await expect(btn).toBeVisible();
    await btn.click();
    const sheet = page.getByRole("menu", { name: "Menu" });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-cmd="file.open"]')).toBeVisible();
    // Hidden on phones (§2.3): formatted mode, pane windows. Area quote is offered.
    await expect(sheet.locator('[data-cmd="edit.areaQuote"]')).toBeVisible();
    await expect(sheet.locator('[data-cmd="view.formatted"], [data-cmd="view.detachPdf"]')).toHaveCount(0);
    await sheet.locator('[data-cmd="help.about"]').click();
    await expect(page.getByRole("dialog", { name: /About PDF Reviewer/ })).toBeVisible();
  });
});
