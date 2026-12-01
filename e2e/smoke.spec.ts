import { test, expect } from "./fixtures";

test("app loads", async ({ page }) => {
  await page.goto("./");
  await expect(page).toHaveTitle("PDF Reviewer");
  await expect(page.locator("#app")).not.toBeEmpty();
});

test("iOS top-edge band: one empty element, hidden in a browser tab, fixed see-through 12 px box when installed", async ({ page }) => {
  await page.goto("./");
  const band = page.locator(".ios-top-edge-band");
  await expect(band).toHaveCount(1);
  await expect(band).toBeHidden();
  // The installed-app rule (display-mode: standalone + iOS) cannot be emulated here: check the rule itself.
  const rule = await page.evaluate(() => {
    const walk = (rules: CSSRuleList, ctx: string[]): string | null => {
      for (const r of Array.from(rules)) {
        if (r instanceof CSSStyleRule && r.selectorText === ".ios-top-edge-band" && ctx.length) return `${ctx.join(" ")} ${r.cssText}`;
        if ("cssRules" in r) {
          const cond = r instanceof CSSMediaRule ? r.conditionText : r instanceof CSSSupportsRule ? r.conditionText : "";
          const hit = walk((r as CSSGroupingRule).cssRules, [...ctx, cond]);
          if (hit) return hit;
        }
      }
      return null;
    };
    for (const s of Array.from(document.styleSheets)) {
      const hit = walk(s.cssRules, []);
      if (hit) return hit;
    }
    return null;
  });
  expect(rule).toMatch(/display-mode:\s*standalone/);
  expect(rule).toMatch(/-webkit-touch-callout:\s*none/);
  for (const decl of [/position: fixed/, /height: 12px/, /pointer-events: none/, /background-clip: text/, /z-index: 2147483647/]) expect(rule).toMatch(decl);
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

test("release manifest lists pdfjs, the app shell and sw.js", async ({ request }) => {
  const res = await request.get("release-manifest.json");
  const m = await res.json();
  expect(m).toMatchObject({ app: "pdf-reviewer", channel: "web" });
  expect(m.build).toMatch(/^[0-9a-f]{12}$/);
  const { files } = m;
  const paths: string[] = files.map((f: { path: string }) => f.path);
  expect(paths).toContain("index.html");
  expect(paths.some((p) => /^assets\/app-core\..+\.js$/.test(p))).toBe(true);
  for (const dir of ["cmaps", "standard_fonts", "wasm", "build", "web"])
    expect(paths.some((p) => new RegExp(`^pdfjs/[^/]+/${dir}/`).test(p)), dir).toBe(true);
  expect(paths).toContain("sw.js");
  expect(paths).toContain("manifest.webmanifest");
  expect(paths.some((p) => /^assets\/vendor-preact\..+\.js$/.test(p))).toBe(true);
  for (const f of files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
});

test("service worker registers and the app works offline", async ({ page, context, browserName, issues }) => {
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
  const { files } = await (await page.request.get("release-manifest.json")).json();
  const worker: string = files.find((f: { path: string }) => /^pdfjs\/[^/]+\/build\/pdf\.worker/.test(f.path)).path;
  // The startup update check (release-manifest.json) may race the offline switch; that failure is expected.
  issues.allow.push(/ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle("PDF Reviewer");
  await expect(page.locator("#app")).not.toBeEmpty();
  // pdf.js files are served from the content-addressed cache while offline.
  expect(await page.evaluate(async (p) => (await fetch(p)).ok, worker)).toBe(true);
  await context.setOffline(false);
});

