import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect } from "./fixtures";

test("app loads", async ({ page }) => {
  await page.goto("./");
  await expect(page).toHaveTitle("PDF Reviewer");
  await expect(page.locator("#app")).not.toBeEmpty();
});

test("manifest is valid and scoped", async ({ page, request }) => {
  await page.goto("./");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/pdf-reviewer/manifest.webmanifest");
  const m = await (await request.get(href!)).json();
  expect(m.id).toBe("/pdf-reviewer/");
  expect(m.start_url).toBe("/pdf-reviewer/");
  expect(m.scope).toBe("/pdf-reviewer/");
  expect(m.display).toBe("standalone");
  expect(m.launch_handler).toEqual({ client_mode: "navigate-new" });
  expect(m.file_handlers[0].accept["application/pdf"]).toContain(".pdf");
  const purposes = m.icons.map((i: { purpose?: string }) => i.purpose ?? "any");
  expect(purposes).toContain("maskable");
  for (const icon of m.icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
});

test("precache manifest lists pdfjs and the app shell", async ({ request }) => {
  const res = await request.get("precache-manifest.json");
  const { files } = await res.json();
  const paths: string[] = files.map((f: { path: string }) => f.path);
  expect(paths).toContain("index.html");
  expect(paths.some((p) => /^assets\/app-core\..+\.js$/.test(p))).toBe(true);
  for (const dir of ["cmaps", "standard_fonts", "wasm", "build", "web"])
    expect(paths.some((p) => new RegExp(`^pdfjs/[^/]+/${dir}/`).test(p)), dir).toBe(true);
  expect(paths).not.toContain("sw.js");
});

test("service worker registers and the app works offline", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "context.setOffline is only reliable with service workers in Chromium");
  await page.goto("./");
  await page.waitForFunction(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return r?.active?.state === "activated";
  }, undefined, { timeout: 60_000 });
  // Registered with the right scope and caches only use our prefix.
  const info = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { scope: r!.scope, caches: await caches.keys() };
  });
  expect(info.scope).toMatch(/\/pdf-reviewer\/$/);
  expect(info.caches.every((n) => n.startsWith("pdf-reviewer-"))).toBe(true);
  // Reload once so the page is controlled, then go offline.
  // Without clients.claim() the first load stays uncontrolled; a later navigation is controlled.
  await expect(async () => {
    await page.reload();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  }).toPass({ timeout: 20_000 });
  const { files } = await (await page.request.get("precache-manifest.json")).json();
  const worker: string = files.find((f: { path: string }) => /^pdfjs\/[^/]+\/build\/pdf\.worker/.test(f.path)).path;
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle("PDF Reviewer");
  await expect(page.locator("#app")).not.toBeEmpty();
  // pdf.js files are served from the precache while offline.
  expect(await page.evaluate(async (p) => (await fetch(p)).ok, worker)).toBe(true);
  await context.setOffline(false);
});

const fixturesDir = resolve(import.meta.dirname, "../fixtures");
const pdfs = existsSync(fixturesDir) ? readdirSync(fixturesDir).filter((f) => f.endsWith(".pdf")) : [];

// The open screen is built by another agent; un-fixme once <input type=file accept=pdf> and a fixture exist.
test.fixme("opens a PDF via the file input", async ({ page }) => {
  await page.goto("./");
  const input = page.locator('input[type="file"][accept*="pdf"]');
  await expect(input).toHaveCount(1);
  await input.setInputFiles(resolve(fixturesDir, pdfs[0] ?? "sample.pdf"));
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
});
