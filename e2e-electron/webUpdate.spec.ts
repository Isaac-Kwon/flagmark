// E2 web layer update (§12.4, §12.8 E2 items 10-12) against a local fake release host signed with a throwaway
// key: a signed newer release is applied (only missing files are downloaded); a bad signature, an unsigned
// manifest, a shell without keys, a lower version and a too-high minShell are refused; a downloaded layer that
// does not boot, or whose files are corrupt, falls back to the embedded layer.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { appVersion, launch, newProfile, openUpdateModal, openUpdatesSettings } from "./helpers";
import { embeddedManifest, makeRelease, startHost, type Host } from "./fakeRelease";

const EMBEDDED_VERSION = () => embeddedManifest().version;

// Main-process introspection exposed by apps/electron/src/main.ts when PDF_REVIEWER_E2E=1 (unpackaged only).
type Rec = { id: string; complete: boolean; booted: boolean; failed: boolean };
type Hooks = { current(): { id: string; embedded: boolean }; records(): Rec[]; blobsDir(): string };
const current = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __pdfReviewerTest: Hooks }).__pdfReviewerTest.current());
const records = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __pdfReviewerTest: Hooks }).__pdfReviewerTest.records());
const blobsDir = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { __pdfReviewerTest: Hooks }).__pdfReviewerTest.blobsDir());

function env(host: Host, extra: Record<string, string> = {}): Record<string, string> {
  return { PDF_REVIEWER_E2E: "1", PDF_REVIEWER_WEB_UPDATE_URL: host.url, PDF_REVIEWER_TEST_PUBKEYS: host.publicKey, ...extra };
}

/** Settings ▸ Updates: [Check for updates] and return the status line (no update offered). */
async function manualCheckStatus(page: Page): Promise<string> {
  await openUpdatesSettings(page);
  await page.getByTestId("update-check").click();
  const status = page.getByTestId("set-updates").getByTestId("update-status");
  await expect(status).not.toHaveText(/Checking/, { timeout: 15_000 });
  return (await status.textContent()) ?? "";
}

test("a signed newer web release downloads only missing files, applies with Reload and survives a restart", async () => {
  const host = await startHost();
  const profile = newProfile();
  try {
    const rel = makeRelease({ version: "99.0.0" });
    host.release = rel;
    let { app, page } = await launch({ userData: profile, env: env(host) });
    // The start-up check finds it: Settings ▸ Updates -> modal.
    await openUpdateModal(page);
    const row = page.locator('.upd-layer[data-layer="web"]');
    await expect(row.getByTestId("update-next")).toHaveText("99.0.0");
    await expect(row.getByTestId("update-notes")).toContainText("Test release 99.0.0");
    // Everything except the new index.html and the extra file is already in the embedded layer.
    await expect(row.getByTestId("upd-size-download")).toHaveAttribute("data-bytes", String(rel.downloadBytes));
    await row.getByTestId("update-start").click();
    await expect(row.getByTestId("update-apply")).toBeVisible({ timeout: 20_000 });
    expect(host.downloads.sort()).toEqual([...rel.bodies.keys()].sort());
    await row.getByTestId("update-apply").click();
    await expect.poll(() => appVersion(page).catch(() => null), { timeout: 20_000 }).toBe("99.0.0");
    await expect.poll(async () => (await records(app)).find((r) => r.booted)?.id ?? null).toBe(rel.id);
    await app.close();

    // Restart: the downloaded layer is newer than the embedded one and stays active (same origin, same notes).
    ({ app, page } = await launch({ userData: profile, env: env(host) }));
    expect(await appVersion(page)).toBe("99.0.0");
    expect(await current(app)).toEqual({ id: rel.id, embedded: false });
    const blobs = await blobsDir(app);
    await app.close();

    // A corrupt blob is detected (SHA-256 on first read) and the shell boots the embedded layer instead.
    const blob = join(blobs, rel.indexSha);
    const size = readFileSync(blob).length;
    writeFileSync(blob, Buffer.alloc(size, 0x20));
    ({ app, page } = await launch({ userData: profile, env: env(host) }));
    await expect.poll(() => appVersion(page).catch(() => null), { timeout: 20_000 }).toBe(EMBEDDED_VERSION());
    expect((await current(app)).embedded).toBe(true);
    expect((await records(app)).find((r) => r.failed)?.id).toBe(rel.id);
    await app.close();
  } finally {
    await host.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("a downloaded web layer that never boots falls back to the embedded layer", async () => {
  const host = await startHost();
  const profile = newProfile();
  try {
    const rel = makeRelease({ version: "98.0.0", broken: true });
    host.release = rel;
    const { app, page } = await launch({ userData: profile, env: env(host, { PDF_REVIEWER_BOOT_TIMEOUT_MS: "3000" }) });
    try {
      await openUpdateModal(page);
      const row = page.locator('.upd-layer[data-layer="web"]');
      await row.getByTestId("update-start").click();
      await row.getByTestId("update-apply").click({ timeout: 20_000 });
      // The broken page never says "booted": after the watchdog the shell serves the embedded layer again.
      await expect(page.getByText(/did not start correctly/)).toBeVisible({ timeout: 20_000 });
      expect(await appVersion(page)).toBe(EMBEDDED_VERSION());
      expect((await current(app)).embedded).toBe(true);
      expect((await records(app)).find((r) => r.id.startsWith("98.0.0"))?.failed).toBe(true);
      // The failed release is not offered again.
      expect(await manualCheckStatus(page)).toMatch(/latest version/);
    } finally {
      await app.close();
    }
  } finally {
    await host.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test("bad signature, unsigned manifest, untrusted key, lower version and too-high minShell are refused", async () => {
  const host = await startHost();
  const profile = newProfile();
  try {
    host.release = makeRelease({ version: "99.0.0" });
    host.signature = "bad";
    let { app, page } = await launch({ userData: profile, env: env(host) });
    expect(await manualCheckStatus(page)).toMatch(/invalid signature/);
    await page.keyboard.press("Escape");

    host.signature = "none";
    expect(await manualCheckStatus(page)).toMatch(/not signed/);
    await page.keyboard.press("Escape");

    host.signature = "good";
    host.release = makeRelease({ version: "0.0.1" });
    expect(await manualCheckStatus(page)).toMatch(/latest version/);
    await page.keyboard.press("Escape");

    host.release = makeRelease({ version: "99.1.0", minShell: 99 });
    await openUpdateModal(page, { check: true });
    const row = page.locator('.upd-layer[data-layer="web"]');
    await expect(row.getByTestId("update-next")).toHaveText("99.1.0");
    await expect(row.getByTestId("update-error")).toContainText("needs a newer desktop app");
    await expect(row.getByTestId("update-start")).toHaveCount(0);
    expect(host.downloads).toEqual([]);
    expect(await appVersion(page)).toBe(EMBEDDED_VERSION());
    await app.close();

    // Without the throwaway test key only the embedded production key is trusted, so a release signed by
    // anyone else is refused (fail closed). (The shell now ships a real key, so the "no keys" state is not
    // reachable from E2E any more; that branch is a one-line guard in webUpdater.check().)
    host.release = makeRelease({ version: "99.0.0" });
    ({ app, page } = await launch({ userData: profile, env: env(host, { PDF_REVIEWER_TEST_PUBKEYS: "" }) }));
    expect(await manualCheckStatus(page)).toMatch(/invalid signature/);
    expect(host.downloads).toEqual([]);
    await app.close();
  } finally {
    await host.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
