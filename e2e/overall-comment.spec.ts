// Overall comment pane: Notes split top / bottom (setting `overallPane`, View menu, notes toolbar toggle). The
// overall comment is exported right after the `# review:` header line, before page 1; it is stored, imported and
// merged with the notes (key 0) but is never a page (navigation, PDF dots). Quotes always go to the page notes;
// formatting, tags and Tab act on the editor that had the focus last.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { fullViewText, notesPageLabel, openFixture, openSettingsDialog, runMenu } from "./c1-helpers";

const PDF = "ko-xelatex.pdf";
const HEADER = "# review: ko-xelatex.pdf · sha256:b9894c45 · lineAlgo:1";
const mod = process.platform === "darwin" ? "Meta" : "Control";

const pageEd = (page: Page) => page.locator("textarea.notes-editor:not(.notes-overall__editor)");
const overallEd = (page: Page) => page.getByTestId("notes-overall-editor");
const overallPane = (page: Page) => page.getByTestId("notes-overall");
const toggle = (page: Page) => page.getByTestId("notes-overall-toggle");
const overallCm = (page: Page) => page.getByTestId("notes-overall-cm");
const overallCmContent = (page: Page) => overallCm(page).locator(".cm-content");
const pageCm = (page: Page) => page.locator(".notes-cm:not(.notes-overall__cm) .cm-content");
const pageBar = (page: Page) => page.getByTestId("notes-format-toolbar");
const overallBar = (page: Page) => page.getByTestId("notes-overall-format-toolbar");

async function enablePretty(page: Page) {
  const pretty = page.getByTestId("notes-pretty");
  await pretty.click();
  await expect(pretty).toHaveAttribute("aria-pressed", "true");
  await expect(overallCmContent(page)).toBeVisible({ timeout: 10_000 });
  await expect(pageCm(page)).toBeVisible({ timeout: 10_000 });
}

async function showPane(page: Page) {
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(overallEd(page)).toBeVisible();
}

async function outputText(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const text = await fullViewText(page);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="fullview"][data-variant="dialog"]')).toHaveCount(0);
  return text;
}

/** Select a sentence on page 1's text layer (as quote-focus.spec.ts does), so Quote is offered. */
async function selectSentence(page: Page, target: string) {
  const ok = await page.evaluate((want0) => {
    const want = want0.replace(/\s+/g, "");
    const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
    if (!layer) return false;
    const map: { node: Text; offset: number }[] = [];
    for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
      }
    }
    const flat = map.map((m) => m.node.data[m.offset]).join("");
    const at = flat.indexOf(want);
    if (at < 0) return false;
    const a = map[at];
    const b = map[at + want.length - 1];
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset + 1);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    b.node.parentElement?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    return true;
  }, target);
  expect(ok).toBe(true);
}

test("pane is hidden by default; toolbar toggle, View menu and Settings switch agree and persist across reload", async ({ page }) => {
  await openFixture(page, PDF);
  await expect(overallPane(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");

  await showPane(page);
  await expect(page.getByTestId("notes-overall-divider")).toBeVisible();
  // The page editor stays below the overall pane.
  const top = await overallEd(page).boundingBox();
  const bottom = await pageEd(page).boundingBox();
  expect(top!.y + top!.height).toBeLessThanOrEqual(bottom!.y);

  // Persisted: still shown after a reload.
  await page.reload();
  await openFixture(page, PDF, { goto: false });
  await expect(overallEd(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // View menu hides it; the Settings switch follows and shows it again.
  await runMenu(page, "view", "view.overallPane");
  await expect(overallPane(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await openSettingsDialog(page);
  const sw = page.getByTestId("set-overall-pane");
  await expect(sw).not.toBeChecked();
  await sw.check();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();
  await expect(overallEd(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");

  // Divider: Arrow Down makes the overall pane taller.
  const divider = page.getByTestId("notes-overall-divider");
  const before = Number(await divider.getAttribute("aria-valuenow"));
  await divider.focus();
  await page.keyboard.press("ArrowDown");
  await expect(divider).toHaveAttribute("aria-valuenow", String(before + 5));

  // The pane's close button hides it too.
  await overallPane(page).getByRole("button", { name: "Hide the overall comment pane" }).click();
  await expect(overallPane(page)).toHaveCount(0);
  await page.reload();
  await openFixture(page, PDF, { goto: false });
  await expect(overallPane(page)).toHaveCount(0);
});

test("overall comment is exported after the header line, page notes in their blocks; page switches keep it; reload keeps it", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await overallEd(page).click();
  await page.keyboard.type("Overall: good paper.\nMinor issues only.");
  await pageEd(page).click();
  await page.keyboard.type("page one note");

  // Switching pages: the page editor follows, the overall comment does not.
  await pageEd(page).press("PageDown");
  await expect(notesPageLabel(page)).toHaveText(/^2p/);
  await expect(pageEd(page)).toHaveValue("");
  await expect(overallEd(page)).toHaveValue("Overall: good paper.\nMinor issues only.");
  await pageEd(page).fill("page two note");

  const text = await outputText(page);
  expect(text.startsWith(
    `${HEADER}\n\nOverall: good paper.\nMinor issues only.\n\n---\n[1p]\npage one note\n\n---\n[2p]\npage two note\n\n---\n## Export history\n`,
  ), text).toBe(true);

  // Persistence: reload and reopen the same PDF.
  await page.reload();
  await openFixture(page, PDF, { goto: false });
  await expect(overallEd(page)).toHaveValue("Overall: good paper.\nMinor issues only.");
  // (the last viewed page, 2, is restored)
  await expect(notesPageLabel(page)).toHaveText(/^2p/);
  await expect(pageEd(page)).toHaveValue("page two note");

  // Hiding the pane does not drop the overall comment from the output.
  await toggle(page).click();
  await expect(overallPane(page)).toHaveCount(0);
  expect(await outputText(page)).toContain(`${HEADER}\n\nOverall: good paper.\nMinor issues only.\n\n---\n[1p]\n`);
});

test("quotes go to the page notes even when the overall editor had the focus last", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await overallEd(page).click();
  await page.keyboard.type("overall text");
  await selectSentence(page, "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.");
  await page.getByRole("button", { name: /^Quote/ }).click();
  await expect(pageEd(page)).toHaveValue(/```\n\n$/);
  await expect(pageEd(page)).toBeFocused();
  await expect(overallEd(page)).toHaveValue("overall text");
});

test("formatting, tags and Tab act on the overall editor when it had the focus last", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await pageEd(page).click();
  await page.keyboard.type("page");

  // Mod+B wraps the selection in the overall editor.
  await overallEd(page).click();
  await page.keyboard.type("word");
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+b`);
  await expect(overallEd(page)).toHaveValue("**word**");

  // Review tag shortcut.
  await page.keyboard.press("End");
  await page.keyboard.press(`${mod}+1`);
  await expect(overallEd(page)).toHaveValue("**word** [Delete] ");

  // Tab nests a list item; Enter continues the list.
  await overallEd(page).fill("");
  await page.keyboard.type("- item");
  await page.keyboard.press("Tab");
  await expect(overallEd(page)).toHaveValue("  - item");
  await page.keyboard.press("Enter");
  await expect(overallEd(page)).toHaveValue("  - item\n  - ");

  // Toolbar button: focus moves to the button, the overall editor stays the target.
  await overallEd(page).fill("quoted");
  await overallEd(page).click();
  await overallBar(page).locator('[data-format="quote"]').click();
  await expect(overallEd(page)).toHaveValue("> quoted");

  await expect(pageEd(page)).toHaveValue("page");

  // Back in the page editor, the shortcut acts there again.
  await pageEd(page).click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.press(`${mod}+b`);
  await expect(pageEd(page)).toHaveValue("**page**");
  await expect(overallEd(page)).toHaveValue("> quoted");

  // Ctrl+Alt+Up / Down move between the two editors.
  await page.keyboard.press("Control+Alt+ArrowUp");
  await expect(overallEd(page)).toBeFocused();
  await page.keyboard.press("Control+Alt+ArrowDown");
  await expect(pageEd(page)).toBeFocused();
});

test("importing a review with an overall comment fills the overall editor; a conflict names it", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  const input = page.locator('input[type="file"][accept*=".md"]');
  const review = (overall: string) =>
    Buffer.from(`${HEADER}\n\n${overall}\n\n---\n[1p]\nimported page note\n\n---\n## Export history\n`, "utf8");

  await input.setInputFiles({ name: "ko-xelatex.review.md", mimeType: "text/markdown", buffer: review("Imported overall comment.") });
  await expect(overallEd(page)).toHaveValue("Imported overall comment.");
  await expect(pageEd(page)).toHaveValue("imported page note");

  // Importing again: the overall comment conflicts like a page and is labelled as such.
  await input.setInputFiles({ name: "ko-xelatex-2.review.md", mimeType: "text/markdown", buffer: review("Second overall.") });
  const dlg = page.getByRole("dialog", { name: "Pages already have notes" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("Overall comment");
  await dlg.getByRole("button", { name: "Replace" }).click();
  await expect(overallEd(page)).toHaveValue("Second overall.");
  await expect(pageEd(page)).toHaveValue("imported page note");
});

test("the overall comment is not a page: no next-page-with-notes, no PDF dot", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await overallEd(page).fill("only an overall comment");
  const next = page.getByRole("button", { name: "Next page with notes" });
  const prev = page.getByRole("button", { name: "Previous page with notes" });
  await expect(next).toBeDisabled();
  await expect(prev).toBeDisabled();
  await expect(page.locator("[data-pr-has-notes]")).toHaveCount(0);

  // A page note on page 2 is found from page 1, and only that page gets a dot.
  await pageEd(page).press("PageDown");
  await expect(notesPageLabel(page)).toHaveText(/^2p/);
  await pageEd(page).fill("page two");
  await pageEd(page).press("PageUp");
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  await expect(next).toBeEnabled();
  await expect(prev).toBeDisabled();
  await expect(page.locator('[data-pr-has-notes][data-page-number="2"]')).toHaveCount(1);
  await expect(page.locator("[data-pr-has-notes]")).toHaveCount(1);
});

test("formatted mode: the overall comment uses the formatted editor, keeps text across mode switches and exports it", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await overallEd(page).click();
  await page.keyboard.type("typed in markdown");
  await pageEd(page).click();
  await page.keyboard.type("page note");

  await enablePretty(page);
  await expect(overallEd(page)).toBeHidden();
  await expect(overallCmContent(page)).toContainText("typed in markdown");
  await expect(pageCm(page)).toContainText("page note");

  // Typing Markdown renders: the bold run gets its mark element.
  await overallCmContent(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" **bold** text");
  await expect(overallCmContent(page).locator(".cm-md-strong")).toHaveCount(1);
  await expect(pageCm(page).locator(".cm-md-strong")).toHaveCount(0);

  const text = await outputText(page);
  expect(text.startsWith(`${HEADER}

typed in markdown **bold** text

---
[1p]
page note

---
`), text).toBe(true);

  // Back to Markdown: same text in the textarea.
  await page.getByTestId("notes-pretty").click();
  await expect(overallEd(page)).toBeVisible();
  await expect(overallEd(page)).toHaveValue("typed in markdown **bold** text");
  await expect(pageEd(page)).toHaveValue("page note");
});

test("toolbars: each acts only on its own editor; the overall one reflects the overall selection", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await expect(pageBar(page)).toBeVisible();
  await expect(overallBar(page)).toBeVisible();

  await pageEd(page).click();
  await page.keyboard.type("page");
  await overallEd(page).click();
  await page.keyboard.type("word");
  await page.keyboard.press(`${mod}+a`);
  await overallBar(page).locator('[data-format="bold"]').click();
  await expect(overallEd(page)).toHaveValue("**word**");
  await expect(pageEd(page)).toHaveValue("page");

  // Caret inside the bold text: the overall Bold button is pressed, the page one is not.
  await overallEd(page).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(overallBar(page).locator('[data-format="bold"]')).toHaveAttribute("aria-pressed", "true");
  await expect(pageBar(page).locator('[data-format="bold"]')).toHaveAttribute("aria-pressed", "false");

  // The page toolbar acts on the page editor only.
  await pageEd(page).click();
  await page.keyboard.press(`${mod}+a`);
  await pageBar(page).locator('[data-format="bold"]').click();
  await expect(pageEd(page)).toHaveValue("**page**");
  await expect(overallEd(page)).toHaveValue("**word**");

  // Tag buttons follow the same split.
  const tag = overallBar(page).locator("[data-tag]").first();
  await expect(tag).toBeVisible();
  const label = (await tag.getAttribute("data-tag"))!;
  await overallEd(page).click();
  await page.keyboard.press("End");
  await tag.click();
  await expect(overallEd(page)).toHaveValue(`**word** [${label}] `);
  await expect(pageEd(page)).toHaveValue("**page**");
});

test("toolbars in formatted mode: the overall Bold wraps the overall selection only", async ({ page }) => {
  await openFixture(page, PDF);
  await showPane(page);
  await pageEd(page).click();
  await page.keyboard.type("page");
  await enablePretty(page);

  await overallCmContent(page).click();
  await page.keyboard.type("word");
  await page.keyboard.press(`${mod}+a`);
  await overallBar(page).locator('[data-format="bold"]').click();
  // Move the caret out of the overall editor so its markers are hidden and the run renders as bold.
  await pageCm(page).click();
  await expect(overallCmContent(page).locator(".cm-md-strong")).toHaveCount(1);
  await expect(pageCm(page)).toContainText("page");
  await expect(pageCm(page).locator(".cm-md-strong")).toHaveCount(0);

  // Page toolbar after focusing the page editor: page only.
  await pageCm(page).click();
  await page.keyboard.press(`${mod}+a`);
  await pageBar(page).locator('[data-format="bold"]').click();

  const text = await outputText(page);
  expect(text.startsWith(`${HEADER}

**word**

---
[1p]
**page**

---
`), text).toBe(true);
});
