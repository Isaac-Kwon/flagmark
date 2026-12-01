// File ▸ Send to LaTeX sources… (spec §10.8): the shell finds main.tex from the PDF's location, the dialog writes a
// comments file (sources untouched), inserts % blocks, and removes them again byte for byte.
import { expect, test, type Page } from "@playwright/test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIX, launch, newProfile, selectSentence } from "./helpers";

const SENTENCE = "This document exercises the optional SyncTeX support of the PDF reviewer.";

/** A LaTeX project as latexmk leaves it: main.tex, ch/intro.tex, main.pdf and main.synctex.gz side by side. */
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-e2e-latex-"));
  mkdirSync(join(dir, "ch"));
  cpSync(FIX("synctex/src/main.tex"), join(dir, "main.tex"));
  cpSync(FIX("synctex/src/ch/intro.tex"), join(dir, "ch/intro.tex"));
  cpSync(FIX("synctex/main.pdf"), join(dir, "main.pdf"));
  // Its Input paths point at another machine (/home/author/project): found through the relative layout.
  cpSync(FIX("synctex/main.synctex.gz"), join(dir, "main.synctex.gz"));
  return dir;
}

async function openSend(page: Page): Promise<void> {
  await page.locator('.menubar-item[data-menu="file"]').click();
  await page.locator('.menu [data-cmd="file.latexSend"]').click();
  await expect(page.getByTestId("latex-send")).toBeVisible();
  await expect(page.getByTestId("latex-main")).toBeVisible({ timeout: 20_000 });
}

async function quoteAndComment(page: Page): Promise<void> {
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  await selectSentence(page, SENTENCE);
  await page.getByRole("button", { name: /^Quote/ }).click();
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/```\nThis document exercises/);
  await ta.press("Control+End");
  await ta.pressSequentially("Say which support.");
}

test("opened with the file chooser: main.tex is found; comments file, % blocks and their removal", async () => {
  const profile = newProfile();
  const dir = project();
  const mainBefore = readFileSync(join(dir, "main.tex"));
  const { app, page, issues } = await launch({ userData: profile });
  try {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /Open a PDF/ }).click();
    await (await chooser).setFiles(join(dir, "main.pdf"));
    await quoteAndComment(page);

    // 1. Comments file (default): only main-review.tex appears.
    await openSend(page);
    await expect(page.getByTestId("latex-how")).toHaveAttribute("data-how", "synctex");
    await expect(page.getByTestId("latex-main")).toContainText("main.tex");
    await expect(page.getByTestId("latex-action-comments")).toBeChecked();
    await expect(page.getByTestId("latex-summary")).toContainText("1 comments: 1 placed");
    await expect(page.getByTestId("latex-line")).toHaveText("\\usepackage[comments=main-review.tex]{reviewable}");
    await page.getByTestId("latex-apply").click();
    await expect(page.getByTestId("latex-send")).toHaveCount(0);
    const comments = readFileSync(join(dir, "main-review.tex"), "utf8");
    expect(comments).toMatch(/^% reviewable comments/);
    expect(comments).toMatch(/\\ReviewableComment\{R1\}\{main\.tex\}\{\d+\}\{\d+\}\{1\}\{This document exercises[^}]*\}\{Say which support\.\}/);
    expect(comments).not.toContain(dir.replace(/\\/g, "/"));
    expect(readFileSync(join(dir, "main.tex"))).toEqual(mainBefore);

    // 2. % blocks into the sources (no git here: .bak first).
    await openSend(page);
    await page.getByTestId("latex-action-insert").check();
    await expect(page.getByTestId("latex-summary")).toContainText("1 blocks to write in 1 file(s)");
    await page.getByTestId("latex-apply").click();
    await expect(page.getByTestId("latex-send")).toHaveCount(0);
    const merged = readFileSync(join(dir, "main.tex"), "utf8");
    expect(merged).toMatch(/% >>> review [^\n]+\n% > This document exercises/);
    expect(existsSync(join(dir, "main.tex.bak"))).toBe(true);

    // 3. Remove: byte-identical to the original.
    await openSend(page);
    await page.getByTestId("latex-action-remove").check();
    await expect(page.getByTestId("latex-summary")).toContainText("1 review blocks in 1 file(s)");
    await page.getByTestId("latex-apply").click();
    await expect(page.getByTestId("latex-send")).toHaveCount(0);
    expect(readFileSync(join(dir, "main.tex"))).toEqual(mainBefore);
    expect(issues.errors).toEqual([]);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("opened from the command line: found too; a file changed meanwhile is never overwritten", async () => {
  const profile = newProfile();
  const dir = project();
  const { app, page } = await launch({ userData: profile, args: [join(dir, "main.pdf")] });
  try {
    await quoteAndComment(page);
    await openSend(page);
    await expect(page.getByTestId("latex-how")).toHaveAttribute("data-how", "synctex");
    await page.getByTestId("latex-action-insert").check();
    await expect(page.getByTestId("latex-summary")).toContainText("1 blocks");
    // The author edits main.tex while the dialog is open.
    const edited = readFileSync(join(dir, "main.tex"), "utf8") + "% edited by the author\n";
    writeFileSync(join(dir, "main.tex"), edited);
    await page.getByTestId("latex-apply").click();
    await expect(page.getByTestId("latex-error")).toContainText("changed on disk");
    expect(readFileSync(join(dir, "main.tex"), "utf8")).toBe(edited);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
