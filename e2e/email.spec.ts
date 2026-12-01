// Email version (File ▸ Email version…): plain text for an email to the author, with the PDF's printed LaTeX
// `lineno` numbers when present (fixtures/en-lineno.pdf) and quote-only locations otherwise. Copying it is not an
// export (no history entry, unexported-changes state untouched).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { fullViewText, openFixture, runMenu } from "./c1-helpers";

/**
 * Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive, lineno margin numbers
 * skipped while matching but still inside the selected range, as with a mouse), then Quote.
 */
async function quote(page: Page, sentence: string) {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
    if (!layer) return false;
    const map: { node: Text; offset: number }[] = [];
    for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
      if (/^\s*\d+\s*$/.test(sp.textContent ?? "")) continue;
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
  }, sentence);
  expect(ok).toBe(true);
  await page.getByRole("button", { name: /^Quote/ }).click();
}

const ta = (page: Page) => page.locator("textarea.notes-editor");
/** Number of entries in the full view's export history (the preview always adds the would-be entry). */
const historyLines = (full: string) => full.split("## Export history\n")[1].trim().split("\n").length;

async function appendComment(page: Page, text: string) {
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(text + "\n\n");
}

test("email version uses printed lineno numbers, and copying it is not an export", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill("General: the abstract is missing.\n\n");
  await ta(page).blur();
  await quote(page, "the comparator offset is calibrated once");
  await quote(page, "fixed at exactly one point two volts");
  // Put a comment under each quote block (blocks as the app inserted them, §4.5).
  const blocks = (await ta(page).inputValue()).split(/\n(?=line \d)/).map((b) => b.trim());
  expect(blocks).toHaveLength(3);
  const quoteBlock = (needle: string) => blocks.find((b) => b.startsWith("line ") && b.includes(needle))!;
  await ta(page).fill(
    `${blocks[0]}\n\n${quoteBlock("comparator")}\nSay how often.\n\n${quoteBlock("one point two")}\nGive the tolerance.\n`,
  );

  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const historyBefore = historyLines(await fullViewText(page));
  await page.keyboard.press("Escape");

  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  await expect(dlg.getByTestId("email-status")).toHaveText(/found on 1 of 1 pages/);
  await expect(dlg.getByTestId("email-text")).toHaveValue(
    [
      "1. p. 1: General: the abstract is missing.",
      "",
      '2. p. 1, l. 2: "the comparator offset is calibrated once"',
      "   Say how often.",
      "",
      '3. p. 1, ll. 9–10: "fixed at exactly one point two volts"',
      "   Give the tolerance.",
      "",
    ].join("\n"),
  );

  // PDF Reviewer's own line numbers: the "line N" of each quote head.
  const own = (needle: string) => {
    const m = /^line (\d+)(?:-(\d+))?/.exec(quoteBlock(needle))!;
    return m[2] && m[2] !== m[1] ? `ll\\. ${m[1]}–${m[2]}` : `l\\. ${m[1]}`;
  };
  await dlg.getByTestId("email-lines").selectOption("app");
  await expect(dlg.getByTestId("email-status")).toHaveText(/as PDF Reviewer counts them/);
  await expect(dlg.getByTestId("email-text")).toHaveValue(new RegExp(`^2\\. p\\. 1, ${own("comparator")}: "the comparator`, "m"));
  await expect(dlg.getByTestId("email-text")).toHaveValue(new RegExp(`^3\\. p\\. 1, ${own("one point two")}: "fixed at`, "m"));

  // Without line numbers: quote-only locations.
  await dlg.getByTestId("email-lines").selectOption("none");
  await expect(dlg.getByTestId("email-text")).toHaveValue(/^2\. p\. 1: "the comparator offset is calibrated once"$/m);

  // Grouped by page: a page heading, and the page drops out of each comment's location.
  await dlg.getByTestId("email-lines").selectOption("printed");
  await dlg.getByTestId("email-group").check();
  await expect(dlg.getByTestId("email-text")).toHaveValue(
    [
      "Page 1",
      "",
      "1. General: the abstract is missing.",
      "",
      '2. l. 2: "the comparator offset is calibrated once"',
      "   Say how often.",
      "",
      '3. ll. 9–10: "fixed at exactly one point two volts"',
      "   Give the tolerance.",
      "",
    ].join("\n"),
  );
  await dlg.getByTestId("email-group").uncheck();

  await dlg.getByTestId("email-copy").click();
  await expect(dlg).toBeHidden();
  // The review file's history is unchanged (copying the email version is not an export).
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  expect(historyLines(await fullViewText(page))).toBe(historyBefore);
});

test("email version of a PDF without line numbers: auto uses PDF Reviewer's, printed-only locates by quote", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await quote(page, "We present a fixture paper");
  await appendComment(page, "Too vague.");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page.getByTestId("full-email").click();
  const dlg = page.getByTestId("email-view");
  // Auto (the default): no printed numbers in this PDF, so PDF Reviewer's own.
  await expect(dlg.getByTestId("email-lines")).toHaveValue("auto");
  await expect(dlg.getByTestId("email-status")).toHaveText(/No printed line numbers .* using PDF Reviewer's/);
  const own = /^1\. p\. 1, ll?\. \d+(–\d+)?: "We present a fixture paper"\n {3}Too vague\.\n$/;
  await expect(dlg.getByTestId("email-text")).toHaveValue(own);
  await dlg.getByTestId("email-lines").selectOption("app");
  await expect(dlg.getByTestId("email-text")).toHaveValue(own);
  // Printed only: none here, so the quote alone locates the comment.
  await dlg.getByTestId("email-lines").selectOption("printed");
  await expect(dlg.getByTestId("email-status")).toHaveText(/No printed line numbers/);
  await expect(dlg.getByTestId("email-text")).toHaveValue('1. p. 1: "We present a fixture paper"\n   Too vague.\n');
});

test("email format: presets, a template per case, blocks (click, drag, text around a field), JSON, kept after reload", async ({ page, browserName }) => {
  await openFixture(page, "en-lineno.pdf");
  await quote(page, "the comparator offset is calibrated once");
  await appendComment(page, "Say how often.");

  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  const out = dlg.getByTestId("email-text");
  await expect(out).toHaveValue(/^1\. p\. 1, l\. 2: "the comparator offset is calibrated once"\n {3}Say how often\.\n$/);
  await dlg.getByTestId("email-customize").click();

  // Preset.
  await dlg.getByTestId("email-preset").selectOption("reply");
  await expect(out).toHaveValue("Page 1, line 2:\n> the comparator offset is calibrated once\nSay how often.\n");
  await dlg.getByTestId("email-preset").selectOption("numbered");

  // Cases: the comment has a quote and printed line numbers; without line numbers it moves to the other case.
  await expect(dlg.getByTestId("email-case-quoteLines")).toContainText("1");
  await expect(dlg.getByTestId("email-case-quoteNoLines")).toContainText("0");
  await dlg.getByTestId("email-lines").selectOption("none");
  await expect(dlg.getByTestId("email-case-quoteNoLines")).toContainText("1");
  await dlg.getByTestId("email-case-quoteNoLines").click();
  await dlg.getByTestId("email-mode-text").click();
  await dlg.getByTestId("email-template").fill("p{page} «{quote}» {comment}");
  await expect(out).toHaveValue("1. p1 «the comparator offset is calibrated once» Say how often.\n");
  await dlg.getByTestId("email-lines").selectOption("printed");
  await expect(out).toHaveValue(/^1\. p\. 1, l\. 2: "the comparator/); // the other case's template is untouched

  // Blocks: select the Quote block of the "quote + line numbers" case, add text around it.
  await dlg.getByTestId("email-case-quoteLines").click();
  await dlg.getByTestId("email-mode-builder").click();
  const builder = dlg.getByTestId("email-builder");
  await builder.locator('.eb-block[data-field="quote"]').click();
  await dlg.getByTestId("eb-before").fill("«");
  await dlg.getByTestId("eb-after").fill("»");
  await expect(out).toHaveValue(/^1\. p\. 1, l\. 2: "«the comparator offset is calibrated once»"\n/);
  await expect(dlg.getByTestId("email-preset")).toHaveValue("custom");

  // Greeting: add the file name (drag in Chromium, click elsewhere) and a text block.
  await dlg.getByTestId("email-part-header").click();
  if (browserName === "chromium") await dlg.getByTestId("eb-add-file").dragTo(builder.locator(".eb-canvas"));
  else await dlg.getByTestId("eb-add-file").click();
  await dlg.getByTestId("eb-add-text").click();
  await expect(builder.locator(".eb-text")).toBeFocused();
  await page.keyboard.type(" comments:");
  await expect(out).toHaveValue(/^en-lineno\.pdf comments:\n\n1\. p\. 1/);
  await dlg.getByTestId("email-mode-text").click();
  await expect(dlg.getByTestId("email-template")).toHaveValue("{file} comments:");

  // JSON export (a file with kind / version / every template) and import (pasted).
  const download = page.waitForEvent("download");
  await dlg.getByTestId("email-json-export").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("email-format.json");
  const json = JSON.parse(await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString("utf8")));
  expect(json).toMatchObject({ kind: "pdf-reviewer/email-format", version: 4, format: { header: "{file} comments:", quoteNoLines: "p{page} «{quote}» {comment}", marker: "number" } });
  await dlg.getByTestId("email-json-open").click();
  await dlg.getByTestId("email-json-text").fill(JSON.stringify({ format: { ...json.format, header: "Dear authors,\n\nMy {count} comments on {file}:" } }));
  await dlg.getByTestId("email-json-apply").click();
  await expect(dlg.getByTestId("email-json-import")).toBeHidden();
  await expect(out).toHaveValue(/^Dear authors,\n\nMy 1 comments on en-lineno\.pdf:\n\n1\. /);
  await dlg.getByTestId("email-json-open").click();
  await dlg.getByTestId("email-json-text").fill('{"theme":"dark"}');
  await dlg.getByTestId("email-json-apply").click();
  await expect(dlg.getByRole("alert")).toContainText("no email format templates");
  await dlg.getByRole("button", { name: "Cancel" }).click();

  // The format is a setting: still there after reloading the app.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1000); // let the notes reach IndexedDB
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "file", "file.emailView");
  await expect(page.getByTestId("email-text")).toHaveValue(/^Dear authors,\n\nMy 1 comments on en-lineno\.pdf:\n\n1\. p\. 1, l\. 2: "«the comparator/);
});

test("email format editor shows an example when there are no notes", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  await expect(dlg).toContainText("No notes yet");
  await expect(dlg.getByTestId("email-text")).toHaveValue(/^1\. p\. 2: The figures on this page/);
  await expect(dlg.getByTestId("email-copy")).toBeDisabled();
});

test("email: show how each part was recognized, click a part to edit its template", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill("General: fine.\n\n");
  await ta(page).blur();
  await quote(page, "the comparator offset is calibrated once");
  await quote(page, "fixed at exactly one point two volts");

  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  await expect(dlg.getByTestId("email-status")).toHaveText(/found on 1 of 1 pages/);
  await dlg.getByTestId("email-show-parts").check();
  const parts = dlg.getByTestId("email-parts");
  const blocks = parts.locator(".ep-block");
  await expect(blocks).toHaveCount(3);
  expect(await blocks.evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")))).toEqual(["pageItem", "quoteLines", "quoteLines"]);
  // (The order of the two quotes in the note depends on where the editor put them; find them by text.)
  const single = blocks.filter({ hasText: "the comparator offset" });
  const range = blocks.filter({ hasText: "one point two" });
  await expect(single.getByTestId("ep-tag")).toHaveText("Comment · Quote + line numbers · One line");
  await expect(range.getByTestId("ep-tag")).toHaveText("Comment · Quote + line numbers · Line range");
  await expect(range.locator('[data-field="lines"]')).toHaveAttribute("data-line-kind", "lineRange");
  await expect(range.locator('[data-field="lines"]')).toHaveText("ll. 9–10");
  await expect(single.locator('[data-field="quote"]')).toHaveText("the comparator offset is calibrated once");
  // The copied text is unchanged.
  await expect(dlg.getByTestId("email-text")).toHaveValue(/^1\. p\. 1: General: fine\.\n\n2\. p\. 1, ll?\. /);

  // Click a block: the editor opens on its template; click line numbers: on the line template.
  await blocks.nth(0).click();
  await expect(dlg.getByTestId("email-format")).toBeVisible();
  await expect(dlg.getByTestId("email-case-pageItem")).toHaveAttribute("aria-selected", "true");
  await range.locator('[data-field="lines"]').click();
  await expect(dlg.getByTestId("email-part-lines")).toHaveAttribute("aria-selected", "true");
  await expect(dlg.getByTestId("email-case-lineRange")).toHaveAttribute("aria-selected", "true");

  // Greeting / closing are parts too.
  await dlg.getByTestId("email-part-header").click();
  await dlg.getByTestId("email-mode-text").click();
  await dlg.getByTestId("email-template").fill("Dear {reviewer}authors,");
  await expect(blocks.first()).toHaveAttribute("data-kind", "header");
});

test("email: list marker for every comment at once, and removing numbers written in the templates", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill("First page note\nsecond line.\n\nAnother? No: one page note.\n");
  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  const out = dlg.getByTestId("email-text");
  await expect(out).toHaveValue("1. p. 1: First page note\n         second line.\n\n         Another? No: one page note.\n");
  await dlg.getByTestId("email-customize").click();

  await dlg.getByTestId("email-marker").selectOption("bullet");
  await expect(out).toHaveValue(/^• p\. 1: First page note\n {8}second line\./);
  await dlg.getByTestId("email-marker").selectOption("none");
  await expect(out).toHaveValue(/^p\. 1: First page note\n {6}second line\./);
  await expect(dlg.getByTestId("email-remove-numbers")).toHaveCount(0);

  // A template that writes the number itself: the button removes it from every comment template at once.
  await dlg.getByTestId("email-case-pageItem").click();
  await dlg.getByTestId("email-mode-text").click();
  await dlg.getByTestId("email-template").fill("{n}. P{page}: {comment}");
  await expect(out).toHaveValue(/^1\. P1: First page note/);
  await dlg.getByTestId("email-remove-numbers").click();
  await expect(dlg.getByTestId("email-template")).toHaveValue("P{page}: {comment}");
  await expect(dlg.getByTestId("email-remove-numbers")).toHaveCount(0);
  await dlg.getByTestId("email-marker").selectOption("dash");
  await expect(out).toHaveValue(/^- P1: First page note\n {6}second line\./);
});

test("email format: the whole format as JSON, edited in place", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await ta(page).fill("A page note.\n");
  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  const out = dlg.getByTestId("email-text");
  await expect(out).toHaveValue("1. p. 1: A page note.\n");
  await dlg.getByTestId("email-customize").click();
  await dlg.getByTestId("email-mode-json").click();

  const editor = dlg.getByTestId("email-json-edit");
  const json = JSON.parse(await editor.inputValue());
  expect(json).toMatchObject({ kind: "pdf-reviewer/email-format", format: { pageItem: "[[p. {page}: ]]{comment}", marker: "number" } });
  await expect(dlg.getByTestId("email-part-comment")).toHaveCount(0); // JSON covers every part at once

  // A valid edit applies at once.
  await editor.fill(JSON.stringify({ ...json, format: { ...json.format, pageItem: "PAGE {page} :: {comment}", marker: "bullet" } }, null, 2));
  await expect(out).toHaveValue("• PAGE 1 :: A page note.\n");
  await expect(dlg.getByTestId("email-json-status")).not.toHaveClass(/is-error/);

  // Invalid JSON: the reason is shown and nothing changes.
  await editor.fill('{ "format": { "pageItem": 3 } }');
  await expect(dlg.getByTestId("email-json-status")).toContainText('"pageItem" must be a string');
  await editor.fill("{ not json");
  await expect(dlg.getByTestId("email-json-status")).toContainText("not JSON");
  await expect(editor).toHaveAttribute("aria-invalid", "true");
  await expect(out).toHaveValue("• PAGE 1 :: A page note.\n");

  // The other modes show the edit made in JSON; back in JSON, the text follows the current format.
  await dlg.getByTestId("email-mode-text").click();
  await dlg.getByTestId("email-case-pageItem").click();
  await expect(dlg.getByTestId("email-template")).toHaveValue("PAGE {page} :: {comment}");
  await dlg.getByTestId("email-marker").selectOption("dash");
  await dlg.getByTestId("email-mode-json").click();
  expect(JSON.parse(await editor.inputValue()).format).toMatchObject({ pageItem: "PAGE {page} :: {comment}", marker: "dash" });
});
