// C3: settings, first-run guide, reviewer name (11-12), recent documents with on-device PDF copies (19), #pdf= links (7.2).
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, fullViewText, openFixture, openSettingsDialog } from "./c1-helpers";

const PDF = "ko-xelatex.pdf";

const openSettings = (page: Page) => openSettingsDialog(page);
const closeDialog = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

/** Wait until the PDF copy of the open document is stored (OPFS or the IndexedDB fallback). */
async function waitForCopy(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        let n = 0;
        try {
          const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("pdf-reviewer-copies");
          for await (const _ of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) n++;
        } catch {
          /* no OPFS directory */
        }
        if (n === 0) {
          n = await new Promise<number>((res) => {
            const r = indexedDB.open("pdf-reviewer-pdfs");
            r.onerror = () => res(0);
            r.onsuccess = () => {
              const db = r.result;
              if (!db.objectStoreNames.contains("pdfs")) return res(0);
              const c = db.transaction("pdfs").objectStore("pdfs").count();
              c.onsuccess = () => res(c.result);
            };
          });
        }
        return n;
      }),
    )
    .toBeGreaterThan(0);
}

/** Write a note, then switch pages so it is flushed to IndexedDB. */
async function writeNote(page: Page, text: string) {
  await page.locator("textarea.notes-editor").fill(text);
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");
  await expect(page.locator("textarea.notes-editor")).toHaveValue(text);
}

test("first run: guide card with name field can be skipped once", async ({ page }) => {
  await page.goto("./");
  const card = page.getByTestId("guide-card");
  await expect(card).toBeVisible();
  await expect(card.getByRole("listitem")).toHaveCount(3);
  await expect(page.getByTestId("guide-name")).toBeVisible();
  await page.getByTestId("guide-skip").click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
  await expect(page.getByTestId("guide-card")).toHaveCount(0);
  // Reopenable from Settings.
  await openSettings(page);
  await page.getByRole("button", { name: "Show the quick guide" }).click();
  await expect(page.getByRole("dialog", { name: "Quick start" })).toBeVisible();
});

test("reviewer name appears in the header and saved file name; unnamed export omits it", async ({ page }) => {
  // Use the download path in every browser (Chromium would show a native save picker).
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto("./");
  await page.getByTestId("guide-name").fill("J. Doe");
  await page.getByTestId("guide-done").click();
  await openFixture(page, PDF, { goto: false });
  await writeNote(page, "hello");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const header = (await fullViewText(page)).split("\n")[0];
  expect(header).toContain("· J. Doe ·");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save", exact: true }).click()]);
  expect(dl.suggestedFilename()).toBe("ko-xelatex.review.J-Doe.md");

});

test("without a reviewer name the author field and file-name part are omitted", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await openFixture(page, PDF);
  await writeNote(page, "hello");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const header = (await fullViewText(page)).split(String.fromCharCode(10))[0];
  expect(header).toMatch(/^# review: ko-xelatex[.]pdf · sha256:[0-9a-f]{8} · lineAlgo:[0-9]+$/);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save", exact: true }).click()]);
  expect(dl.suggestedFilename()).toBe("ko-xelatex.review.md");
});

test("font size setting changes the editor's computed font size; settings survive a reload", async ({ page }) => {
  await page.goto("./");
  await openSettings(page);
  await page.getByTestId("set-scale").selectOption("1.5");
  await page.getByTestId("set-contrast").check();
  await closeDialog(page);
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
  await openFixture(page, PDF, { goto: false });
  const size = () => page.locator("textarea.notes-editor").evaluate((el) => getComputedStyle(el).fontSize);
  expect(await size()).toBe("22.5px");
  await page.reload();
  await openFixture(page, PDF, { goto: false });
  expect(await size()).toBe("22.5px");
  await page.getByTestId("notes-settings").click();
  await page.getByTestId("set-scale").selectOption("1");
  await closeDialog(page);
  expect(await size()).toBe("15px");
});

test("interface size zooms the app: menus open under their title, the PDF canvas keeps device resolution", async ({ page }) => {
  await page.goto("./");
  await openSettings(page);
  await page.getByTestId("set-ui-scale").selectOption("1.5");
  await closeDialog(page);
  await expect(page.locator("html")).toHaveCSS("zoom", "1.5");
  await openFixture(page, PDF, { goto: false });
  // The dropdown is placed from viewport rects: it must sit right under its title, not 1.5× further away.
  await page.locator('.menubar-item[data-menu="file"]').click();
  const [title, menu] = await Promise.all([page.locator('.menubar-item[data-menu="file"]').boundingBox(), page.locator(".menu").first().boundingBox()]);
  expect(Math.abs(menu!.x - title!.x)).toBeLessThan(2);
  expect(Math.abs(menu!.y - (title!.y + title!.height))).toBeLessThan(2);
  await page.keyboard.press("Escape");
  // The PDF scroll container undoes the zoom, so pdf.js renders the canvas at its on-screen size.
  const canvas = page.locator(".prPdf__container canvas").first();
  await expect(canvas).toBeVisible();
  const [backing, shown, dpr] = await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.getBoundingClientRect().width, devicePixelRatio]);
  // pdf.js rounds the backing size a little; an un-undone zoom would be off by 1.5×.
  expect(backing / (shown * dpr)).toBeGreaterThan(0.97);
  expect(backing / (shown * dpr)).toBeLessThan(1.03);
});

test("Ctrl+= / Ctrl+- / Ctrl+0 step the interface size, also while typing in the notes", async ({ page }) => {
  await openFixture(page, PDF);
  const ta = page.locator("textarea.notes-editor");
  await ta.click();
  const zoom = page.locator("html");
  await page.keyboard.press("ControlOrMeta+Equal");
  await expect(zoom).toHaveCSS("zoom", "1.1");
  await page.keyboard.press("ControlOrMeta+Equal");
  await expect(zoom).toHaveCSS("zoom", "1.25");
  await page.keyboard.press("ControlOrMeta+Minus");
  await expect(zoom).toHaveCSS("zoom", "1.1");
  await page.keyboard.press("ControlOrMeta+Digit0");
  await expect(zoom).toHaveCSS("zoom", "1");
  await expect(ta).toHaveValue("");
  // The setting remembers the last size.
  await page.keyboard.press("ControlOrMeta+Minus");
  await page.reload();
  await expect(zoom).toHaveCSS("zoom", "0.9");
});

test("legacy monospace key is migrated into the settings JSON", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("pdf-reviewer:notes-monospace", "1");
      localStorage.setItem("pdf-reviewer:settings", JSON.stringify({ lang: "en", custom: 5 }));
    }
  });
  await page.goto("./");
  await openFixture(page, PDF, { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveClass(/notes-editor--mono/);
  const stored = await page.evaluate(() => ({
    legacy: localStorage.getItem("pdf-reviewer:notes-monospace"),
    s: JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}"),
  }));
  expect(stored.legacy).toBeNull();
  expect(stored.s).toMatchObject({ lang: "en", custom: 5, monospace: true });
});

test("recent list reopens a stored copy without the file chooser; delete copy / notes", async ({ page }) => {
  await openFixture(page, PDF);
  await writeNote(page, "keep me");
  await waitForCopy(page);
  await page.reload();
  const item = page.getByTestId("recent-item");
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(PDF);
  await expect(item).toContainText("1 pages with notes");
  await expect(item).toContainText(/copy \d/); // the copy is written shortly after the first open
  await expect(page.getByTestId("recent-size")).toContainText("PDF copies");

  // Opens directly (no file chooser) and restores the notes.
  let chooser = false;
  page.on("filechooser", () => (chooser = true));
  await item.getByRole("button").first().click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("keep me", { timeout: 20_000 });
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  expect(chooser).toBe(false);

  // Delete only the copy: the entry then asks for the file again, and notes come back when it matches.
  await page.reload();
  await page.getByTestId("recent-del-copy").click();
  await expect(page.getByTestId("recent-item")).toContainText("pick the file again");
  await expect(page.getByTestId("recent-del-copy")).toHaveCount(0);
  const chooserP = page.waitForEvent("filechooser");
  await page.getByTestId("recent-item").getByRole("button").first().click();
  await (await chooserP).setFiles(FIX(PDF));
  await expect(page.locator("textarea.notes-editor")).toHaveValue("keep me", { timeout: 20_000 });
  // Let pdf.js finish opening before the next reload: WebKit reports a reload that cancels the in-flight
  // pdf.worker.mjs load as an uncaught "due to access control checks" page error (harmless, but it fails the
  // console-error fixture).
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });

  // Delete notes (confirm): the entry is gone and the notes with it.
  await page.reload();
  await page.getByTestId("recent-del-notes").click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete notes" }).click();
  await expect(page.getByTestId("recent-item")).toHaveCount(0);
  await openFixture(page, PDF, { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveValue("");
});

test("delete all removes every entry", async ({ page }) => {
  await openFixture(page, PDF);
  await writeNote(page, "x");
  await page.reload();
  await expect(page.getByTestId("recent-item")).toHaveCount(1);
  await page.getByTestId("recent-del-all").click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete all" }).click();
  await expect(page.getByTestId("recent")).toHaveCount(0);
});

test("session-only mode keeps no copy: the recent entry asks for the file", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("pdf-reviewer:settings", JSON.stringify({ pdfStorage: "session", onboardingDone: true }));
    }
  });
  await openFixture(page, PDF);
  await writeNote(page, "s");
  await page.reload();
  await expect(page.getByTestId("recent-item")).toContainText("pick the file again");
});

test("path-and-notes mode reopens through a stored file handle (Chromium, OPFS handle)", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "File System Access handles are Chromium-only");
  await openFixture(page, PDF);
  await writeNote(page, "via handle");
  await waitForCopy(page);
  await page.reload();
  await expect(page.getByTestId("recent-item")).toContainText(/copy \d/);
  await page.getByTestId("recent-del-copy").click();
  await expect(page.getByTestId("recent-item")).toContainText("pick the file again");
  // Stand in for showOpenFilePicker: a handle to a file in OPFS, stored as the locator.
  const bytes = [...readFileSync(FIX(PDF))];
  await page.evaluate(async (data) => {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle("handle-test.pdf", { create: true });
    const w = await fh.createWritable();
    await w.write(new Uint8Array(data));
    await w.close();
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("pdf-reviewer");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const docs: Array<{ sha256: string }> = await new Promise((res) => {
      const r = db.transaction("docs").objectStore("docs").getAll();
      r.onsuccess = () => res(r.result);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction("locators", "readwrite");
      tx.objectStore("locators").put(fh, docs[0].sha256);
      tx.oncomplete = () => res();
    });
    db.close();
  }, bytes);
  await page.reload();
  await expect(page.getByTestId("recent-item")).toContainText("opens the original file");
  let chooser = false;
  page.on("filechooser", () => (chooser = true));
  await page.getByTestId("recent-item").getByRole("button").first().click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("via handle", { timeout: 20_000 });
  expect(chooser).toBe(false);
});

test("path-and-notes mode: a moved file asks again, starting in the stored file's folder", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "File System Access handles are Chromium-only");
  await page.addInitScript(() => {
    // After the switch to handle mode: record the picker options and behave as if the user cancelled.
    if (!sessionStorage.getItem("stubPick")) return;
    (window as unknown as { showOpenFilePicker: unknown }).showOpenFilePicker = async (o: { startIn?: { name?: string }; id?: string }) => {
      (window as unknown as { __pick: unknown }).__pick = { startIn: o.startIn?.name ?? null, id: o.id ?? null };
      throw new DOMException("cancelled", "AbortError");
    };
  });
  // Opened in the default copy mode (the native handle picker cannot be driven); the copy is then dropped.
  await openFixture(page, PDF);
  await writeNote(page, "moved");
  await waitForCopy(page);
  await page.reload();
  await page.getByTestId("recent-del-copy").click();
  await expect(page.getByTestId("recent-item")).toContainText("pick the file again");
  // Store a handle as the locator, then delete its file (the PDF was moved away).
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle("moved-away.pdf", { create: true });
    const db: IDBDatabase = await new Promise((res, rej) => {
      const r = indexedDB.open("pdf-reviewer");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const docs: Array<{ sha256: string }> = await new Promise((res) => {
      const r = db.transaction("docs").objectStore("docs").getAll();
      r.onsuccess = () => res(r.result);
    });
    await new Promise<void>((res) => {
      const tx = db.transaction("locators", "readwrite");
      tx.objectStore("locators").put(fh, docs[0].sha256);
      tx.oncomplete = () => res();
    });
    db.close();
    await root.removeEntry("moved-away.pdf");
    const key = "pdf-reviewer:settings";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), pdfStorage: "handle" }));
    sessionStorage.setItem("stubPick", "1");
  });
  await page.reload();
  await expect(page.getByTestId("recent-item")).toContainText("opens the original file");
  await page.getByTestId("recent-item").getByRole("button").first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __pick?: unknown }).__pick ?? null)).toEqual({
    startIn: "moved-away.pdf",
    id: "open-pdf",
  });
});

test.describe("#pdf= links", () => {
  test.use({ serviceWorkers: "block" });

  test("asks for confirmation with the host, then opens the PDF and clears the fragment", async ({ page }) => {
    const body = readFileSync(FIX(PDF));
    await page.route("**/pdf-reviewer/__linked/doc.pdf", (r) =>
      r.fulfill({ status: 200, contentType: "application/pdf", body, headers: { "access-control-allow-origin": "*" } }),
    );
    await page.goto("./#pdf=" + encodeURIComponent("http://localhost:4173/pdf-reviewer/__linked/doc.pdf"));
    const dlg = page.getByRole("dialog", { name: "Open a PDF from a link" });
    await expect(dlg).toContainText("localhost:4173");
    await expect(page.getByTestId("link-url")).toContainText("/pdf-reviewer/__linked/doc.pdf");
    expect(page.url()).not.toContain("#pdf=");
    await dlg.getByRole("button", { name: "Open" }).click();
    await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
    expect(page.url()).not.toContain("#pdf=");
  });

  test("cancel does not fetch; a failed download shows the drag-and-drop guidance", async ({ page, issues }) => {
    issues.allow.push(/Failed to load resource/, /status of 404/);
    let fetched = 0;
    await page.route("**/pdf-reviewer/__linked/**", (r) => {
      fetched++;
      return r.fulfill({ status: 404, body: "no" });
    });
    const hash = "#pdf=" + encodeURIComponent("http://localhost:4173/pdf-reviewer/__linked/missing.pdf");
    await page.goto("./" + hash);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    expect(fetched).toBe(0);
    await page.goto("about:blank");
    await page.goto("./" + hash);
    await page.getByRole("dialog").getByRole("button", { name: "Open" }).click();
    await expect(page.getByRole("dialog", { name: "Could not download the PDF" })).toContainText("drag");
  });
});
