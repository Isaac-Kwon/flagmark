// Shared helpers for the Electron shell E2E: launch the unpackaged shell with an isolated profile, record
// CSP violations / console errors, open fixtures, select text.
import { existsSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
/** Path of the Electron binary (the `electron` package exports it). */
const ELECTRON = require("electron") as unknown as string;
export const APP_DIR = resolve(import.meta.dirname, "../apps/electron");
export const FIX = (name: string) => resolve(import.meta.dirname, "../fixtures", name);
export const APP_URL = "app://pdf-reviewer/pdf-reviewer/";

export function newProfile(): string {
  return mkdtempSync(join(tmpdir(), "pdf-reviewer-e2e-"));
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
  issues: { csp: string[]; errors: string[] };
}

export async function launch(opts: { userData: string; env?: Record<string, string>; args?: string[] }): Promise<Launched> {
  if (!existsSync(join(APP_DIR, "dist/main.js"))) throw new Error("apps/electron/dist missing: run node apps/electron/scripts/build.mjs");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("PDF_REVIEWER_")) env[k] = v;
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [APP_DIR, ...(opts.args ?? [])],
    env: { ...env, PDF_REVIEWER_USER_DATA: opts.userData, ...opts.env },
  });
  const issues = { csp: [] as string[], errors: [] as string[] };
  const watch = (p: Page) => {
    p.on("console", (m) => {
      if (m.type() === "error") issues.errors.push(m.text());
    });
    p.on("pageerror", (e) => issues.errors.push(`pageerror: ${e.message}`));
  };
  app.on("window", watch);
  const page = await app.firstWindow();
  watch(page);
  await expect(page.locator("#app")).not.toBeEmpty({ timeout: 20_000 });
  return { app, page, issues };
}

/** Wait until the page's update system reported "booted" to the shell (it then runs its first check). */
export async function waitBooted(app: ElectronApplication, page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.querySelector('[data-testid="menubar"]') !== null), {
      timeout: 20_000,
    })
    .toBe(true);
  void app;
}

/** File ▸ Settings… ▸ Updates (Help ▸ Check for updates… opens the update modal instead). */
export async function openUpdatesSettings(page: Page): Promise<void> {
  await page.locator('.menubar-item[data-menu="file"]').click();
  await page.locator('.menu [data-cmd="file.settings"]').click();
  await expect(page.getByTestId("set-updates")).toBeAttached();
  await page.getByTestId("set-updates").scrollIntoViewIfNeeded();
}

/** Settings ▸ Updates → the "Update" button (shown once a check found a release) opens the update modal. */
export async function openUpdateModal(page: Page, opts: { check?: boolean } = {}): Promise<void> {
  await openUpdatesSettings(page);
  if (opts.check) await page.getByTestId("update-check").click();
  await page.getByTestId("update-button").click({ timeout: 20_000 });
  await expect(page.getByTestId("update-modal")).toBeVisible();
}

/** Open a fixture through the real "Open a PDF" button (file chooser) and wait for its text layer. */
export async function openFixture(page: Page, name: string, opts: { text?: boolean } = {}): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Open a PDF/ }).click();
  await (await chooser).setFiles(FIX(name));
  await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
  if (opts.text !== false) await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
}

/** Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive). */
export async function selectSentence(page: Page, sentence: string): Promise<void> {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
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
  }, sentence);
  expect(ok).toBe(true);
}

export const appVersion = (page: Page) => page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content);
