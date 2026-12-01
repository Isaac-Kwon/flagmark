// Electron shell basics (§12.4, §12.8 E1): app:// origin, no service worker, security defaults, quoting,
// notes persisting across restarts (same origin), file association launch, external links, detached panes.
import { rmSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { APP_URL, FIX, launch, newProfile, openFixture, selectSentence } from "./helpers";

const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";

test("loads the web layer from app:// with the CSP header, no service worker and no Node in the page", async () => {
  const profile = newProfile();
  const { app, page, issues } = await launch({ userData: profile });
  try {
    expect(page.url()).toBe(APP_URL);
    await expect(page).toHaveTitle("PDF Reviewer");
    const info = await page.evaluate(async () => {
      const res = await fetch(location.href);
      const regs = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistrations().catch(() => []) : [];
      const w = window as unknown as Record<string, unknown>;
      const shell = w.pdfReviewerShell as { platform: { isElectron: boolean }; shellApi: number } | undefined;
      return {
        csp: res.headers.get("content-security-policy"),
        type: res.headers.get("content-type"),
        swCount: regs.length,
        origin: location.origin,
        isElectron: shell?.platform.isElectron,
        shellApi: shell?.shellApi,
        node: typeof w.require + typeof w.process + typeof w.module,
        secure: isSecureContext,
      };
    });
    expect(info.csp).toContain("default-src 'self'");
    expect(info.csp).toContain("form-action 'none'");
    expect(info.type).toMatch(/^text\/html/);
    expect(info.swCount).toBe(0);
    expect(info.origin).toBe("app://pdf-reviewer");
    expect(info.isElectron).toBe(true);
    expect(info.shellApi).toBe(2);
    expect(info.node).toBe("undefinedundefinedundefined");
    expect(info.secure).toBe(true);
    expect(issues.errors).toEqual([]); // before the probes below, which log their 4xx responses
    // Escaping the web layer is impossible; unknown navigation paths get index.html.
    const probe = await page.evaluate(async () => {
      const st = async (u: string) => (await fetch(u).catch(() => null))?.status ?? -1;
      return {
        dotdot: await st("/pdf-reviewer/%2e%2e/%2e%2e/package.json"),
        enc: await st("/pdf-reviewer/assets%2f..%2fx.js"),
        outside: await st("/package.json"),
        nav: await st("/pdf-reviewer/some/route"),
        missing: await st("/pdf-reviewer/assets/missing.js"),
      };
    });
    // %2e%2e is resolved by the URL parser to a path outside /pdf-reviewer/ (404); an encoded separator is refused.
    expect(probe).toEqual({ dotdot: 404, enc: 400, outside: 404, nav: 200, missing: 404 });
    const webPrefs = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      const p = w.webContents.getLastWebPreferences();
      return { contextIsolation: p?.contextIsolation, sandbox: p?.sandbox, nodeIntegration: p?.nodeIntegration };
    });
    expect(webPrefs).toEqual({ contextIsolation: true, sandbox: true, nodeIntegration: false });
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("quote works and notes persist across a restart (same origin)", async () => {
  const profile = newProfile();
  try {
    {
      const { app, page, issues } = await launch({ userData: profile });
      await openFixture(page, "ko-xelatex.pdf");
      await selectSentence(page, SENTENCE);
      await page.getByRole("button", { name: /^Quote/ }).click();
      const ta = page.locator("textarea.notes-editor");
      await expect(ta).toHaveValue(/^line 5\n```\n이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다\.\n```\n/);
      await ta.press("End");
      await ta.pressSequentially("persist me");
      await page.keyboard.press("PageDown"); // a page switch flushes immediately
      await page.keyboard.press("PageUp");
      await expect(ta).toHaveValue(/persist me/);
      await page.waitForTimeout(800);
      expect(issues.errors).toEqual([]);
      await app.close();
    }
    {
      const { app, page } = await launch({ userData: profile });
      await openFixture(page, "ko-xelatex.pdf");
      await expect(page.locator("textarea.notes-editor")).toHaveValue(/persist me/);
      await app.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("a PDF passed on the command line (file association) opens in the window", async () => {
  const profile = newProfile();
  const { app, page } = await launch({ userData: profile, args: [FIX("ko-xelatex.pdf")] });
  try {
    await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("external links open in the default browser, never in the app", async () => {
  const profile = newProfile();
  const { app, page } = await launch({ userData: profile });
  try {
    // Stub shell.openExternal in the main process and record the URLs instead.
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[] };
      g.__opened = [];
      shell.openExternal = async (url: string) => void g.__opened.push(url);
    });
    await openFixture(page, "link.pdf", { text: false });
    const link = page.locator('.annotationLayer a[href^="https://example.invalid/"]');
    await expect(link).toBeVisible({ timeout: 20_000 });
    const href = await link.getAttribute("href");
    await link.click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)).toEqual([href]);
    // A plain navigation attempt is also diverted.
    await page.evaluate(() => void (location.href = "https://example.invalid/nav"));
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened.length)).toBe(2);
    expect(page.url()).toBe(APP_URL);
    expect(app.windows().length).toBe(1);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("detaching a pane opens an app window with the same preload", async () => {
  const profile = newProfile();
  const { app, page } = await launch({ userData: profile });
  try {
    await openFixture(page, "ko-xelatex.pdf");
    const popupP = app.waitForEvent("window");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const popup = await popupP;
    await expect(popup.locator("textarea.notes-editor")).toBeVisible({ timeout: 15_000 });
    expect(popup.url()).toMatch(/^app:\/\/pdf-reviewer\/pdf-reviewer\/\?pane=notes/);
    expect(await popup.evaluate(() => !!(window as unknown as { pdfReviewerShell?: unknown }).pdfReviewerShell)).toBe(true);
    // Quoting in the main window lands in the detached notes window (BroadcastChannel / opener in Electron).
    await selectSentence(page, SENTENCE);
    await page.getByRole("button", { name: /^Quote/ }).click();
    await expect(popup.locator("textarea.notes-editor")).toHaveValue(/^line 5\n```\n이 문서는/);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
