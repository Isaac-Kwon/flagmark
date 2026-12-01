// User-supplied .synctex.gz (§10.1, §10.3 first bullet, §10.6 L1 item 2) on fixtures/synctex
// (pdflatex -synctex=1 build of src/main.tex with \input{ch/intro}; see fixtures/synctex/build.sh).
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, openFixture } from "./c1-helpers";

const SENTENCE = "The calibration loop settles within forty clock cycles at every corner.";
const MAIN_SENTENCE = "The closing section lives in the main file again.";

/** 1-based line of `text` in a fixture source file. */
function sourceLine(file: string, text: string): number {
  const lines = readFileSync(FIX(`synctex/src/${file}`), "utf8").split(/\r?\n/);
  const i = lines.findIndex((l) => l.includes(text));
  expect(i, `${text} in ${file}`).toBeGreaterThanOrEqual(0);
  return i + 1;
}

/** Select text-layer characters covering `sentence` (whitespace-insensitive) on any page. */
async function selectSentence(page: Page, sentence: string) {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    for (const layer of document.querySelectorAll(".page .textLayer")) {
      const map: { node: Text; offset: number }[] = [];
      for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
        const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
        }
      }
      const at = map.map((m) => m.node.data[m.offset]).join("").indexOf(want);
      if (at < 0) continue;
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
    }
    return false;
  }, sentence);
  expect(ok).toBe(true);
}

async function quote(page: Page, sentence: string): Promise<string> {
  await selectSentence(page, sentence);
  await page.getByRole("button", { name: /^Quote/ }).click();
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/```/);
  return ta.inputValue();
}

async function addSynctex(page: Page, name: string) {
  await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX(`synctex/${name}`));
}

/** Assert the quote head carries `src <file>:<range>` and that the real source line lies in the range. */
function expectSrc(note: string, file: string, sentence: string) {
  const head = note.split("\n")[0];
  const m = /^line \d+(?:-\d+)? · src (\S+):(\d+)(?:-(\d+))?$/.exec(head);
  expect(m, `quote head: ${head}`).not.toBeNull();
  expect(m![1]).toBe(file);
  const l0 = Number(m![2]);
  const l1 = m![3] ? Number(m![3]) : l0;
  const real = sourceLine(file, sentence);
  expect(l0).toBeLessThanOrEqual(real);
  expect(l1).toBeGreaterThanOrEqual(real);
}

test("matching .synctex.gz adds src with the real source line (\\input'ed chapter and main file)", async ({ page }) => {
  await openFixture(page, "synctex/main.pdf");
  await addSynctex(page, "main.synctex.gz");
  await expect(page.locator("div.status")).toContainText("SyncTeX loaded");

  const note = await quote(page, SENTENCE);
  expectSrc(note, "ch/intro.tex", SENTENCE);
  expect(note).toContain(`\`\`\`\nThe calibration loop\nsettles within forty clock cycles at every corner.\n\`\`\``);

  // Page 2 holds the closing section, which comes from main.tex.
  await page.locator("input.prPageInput").fill("2");
  await page.locator("input.prPageInput").press("Enter");
  await expect(page.locator(".page[data-page-number=\"2\"] .textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  const note2 = await quote(page, MAIN_SENTENCE);
  expectSrc(note2, "main.tex", MAIN_SENTENCE);
});

test("mismatching .synctex.gz (other build, same page count) is ignored without errors", async ({ page }) => {
  await openFixture(page, "synctex/main.pdf");
  await addSynctex(page, "main-mismatch.synctex.gz");
  await expect(page.locator("div.status")).toHaveText("synctex mismatch — not used");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const note = await quote(page, SENTENCE);
  expect(note.split("\n")[0]).toMatch(/^line \d+(-\d+)?$/);
});

test("foreign .synctex.gz (another document) is ignored; no synctex = plain quotes", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const plain = await quote(page, "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.");
  expect(plain.split("\n")[0]).toBe("line 5");
  await page.locator("textarea.notes-editor").fill("");
  await addSynctex(page, "main.synctex.gz");
  await expect(page.locator("div.status")).toHaveText("synctex mismatch — not used");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const note = await quote(page, "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.");
  expect(note.split("\n")[0]).toBe("line 5");
});

test("dropping the PDF together with its .synctex.gz", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "synthetic DragEvent with files is only reliable in Chromium");
  await page.goto("./");
  const files = ["main.pdf", "main.synctex.gz"].map((n) => ({ name: n, b64: readFileSync(FIX(`synctex/${n}`)).toString("base64") }));
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.name.endsWith(".pdf") ? "application/pdf" : "application/gzip" }));
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files);
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("div.status")).toContainText("SyncTeX loaded");
  const note = await quote(page, SENTENCE);
  expectSrc(note, "ch/intro.tex", SENTENCE);
});
