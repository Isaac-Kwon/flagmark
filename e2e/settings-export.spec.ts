// Settings ▸ Advanced ▸ Export settings: every setting as JSON; API keys only when the user says so.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openSettingsDialog } from "./c1-helpers";

const KEY = "sk-ant-test-0123456789";

/** Download path in every browser; settings and (optionally) one provider seeded before load. */
async function setup(page: Page, apiKey: string | null) {
  await page.addInitScript(
    ([key]) => {
      delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
      localStorage.setItem("pdf-reviewer:settings", JSON.stringify({ onboardingDone: true, reviewerName: "J. Doe", theme: "dark" }));
      if (key !== null) {
        const p = { id: "p1", name: "Claude", preset: "claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-x", apiKey: key, rememberKey: true, maxInputChars: 100000 };
        localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: "p1" }));
      }
    },
    [apiKey] as const,
  );
  await page.goto("./");
  await openSettingsDialog(page);
}

async function exportJson(page: Page, choice: string | null) {
  const click = page.getByTestId("set-export").click();
  if (choice === null) {
    const [dl] = await Promise.all([page.waitForEvent("download"), click]);
    return { name: dl.suggestedFilename(), json: JSON.parse(readFileSync((await dl.path())!, "utf8")) };
  }
  await click;
  const dlg = page.getByRole("dialog", { name: "Include API keys?" });
  await expect(dlg).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: choice, exact: true }).click()]);
  return { name: dl.suggestedFilename(), json: JSON.parse(readFileSync((await dl.path())!, "utf8")) };
}

test("without API keys: exports at once, no dialog", async ({ page }) => {
  await setup(page, null);
  const { name, json } = await exportJson(page, null);
  expect(name).toMatch(/^pdf-reviewer-settings-\d{4}-\d{2}-\d{2}\.json$/);
  expect(json.format).toBe("pdf-reviewer-settings");
  expect(json.settings.reviewerName).toBe("J. Doe");
  expect(json.settings.theme).toBe("dark");
  expect(json.ai.providers).toEqual([]);
  expect(json.apiKeysIncluded).toBe(false);
});

test("with an API key: the dialog decides whether the key goes in", async ({ page }) => {
  await setup(page, KEY);
  const without = await exportJson(page, "Without keys");
  expect(without.json.apiKeysIncluded).toBe(false);
  expect(without.json.ai.providers[0].apiKey).toBe("");
  expect(without.json.ai.providers[0].model).toBe("claude-x");
  expect(JSON.stringify(without.json)).not.toContain(KEY);

  const withKeys = await exportJson(page, "Include keys");
  expect(withKeys.json.apiKeysIncluded).toBe(true);
  expect(withKeys.json.ai.providers[0].apiKey).toBe(KEY);

  // Cancel: no file.
  let downloaded = false;
  page.on("download", () => (downloaded = true));
  await page.getByTestId("set-export").click();
  await page.getByRole("dialog", { name: "Include API keys?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog", { name: "Include API keys?" })).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(downloaded).toBe(false);
  // The stored key is untouched.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai")!).providers[0].apiKey)).toBe(KEY);
});
