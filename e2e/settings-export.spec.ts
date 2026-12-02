// Settings ▸ Advanced ▸ Export / Import settings: every setting as JSON; API keys only when the box is ticked.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openSettingsDialog } from "./c1-helpers";

const KEY = "sk-ant-test-0123456789";
const PROVIDER = { id: "p1", name: "Claude", preset: "claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-x", rememberKey: true, maxInputChars: 100000 };

/** Download path in every browser; settings and (optionally) one provider seeded on the first load only. */
async function setup(page: Page, apiKey: string | null) {
  await page.addInitScript(
    ([key, provider]) => {
      delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
      if (localStorage.getItem("pdf-reviewer:settings")) return;
      localStorage.setItem("pdf-reviewer:settings", JSON.stringify({ onboardingDone: true, reviewerName: "J. Doe", theme: "dark" }));
      if (key !== null) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [{ ...provider, apiKey: key }], defaultId: "p1" }));
    },
    [apiKey, PROVIDER] as const,
  );
  await page.goto("./");
  await openSettingsDialog(page);
}

async function exportJson(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("set-export").click()]);
  const path = (await dl.path())!;
  return { name: dl.suggestedFilename(), path, json: JSON.parse(readFileSync(path, "utf8")) };
}

async function importFile(page: Page, file: { name: string; buffer: Buffer } | string) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("set-import").click()]);
  await chooser.setFiles(typeof file === "string" ? file : { ...file, mimeType: "application/json" });
}

test("without API keys: no key option, one download with every setting", async ({ page }) => {
  await setup(page, null);
  await expect(page.getByTestId("set-export-keys")).toHaveCount(0);
  const { name, json } = await exportJson(page);
  expect(name).toMatch(/^pdf-reviewer-settings-\d{4}-\d{2}-\d{2}\.json$/);
  expect(json.format).toBe("pdf-reviewer-settings");
  expect(json.settings.reviewerName).toBe("J. Doe");
  expect(json.settings.theme).toBe("dark");
  expect(json.ai.providers).toEqual([]);
  expect(json.apiKeysIncluded).toBe(false);
});

test("with an API key: the box above the button decides, unticked by default", async ({ page }) => {
  await setup(page, KEY);
  const box = page.getByTestId("set-export-keys");
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  const without = await exportJson(page);
  expect(without.json.apiKeysIncluded).toBe(false);
  expect(without.json.ai.providers[0].apiKey).toBe("");
  expect(without.json.ai.providers[0].model).toBe("claude-x");
  expect(JSON.stringify(without.json)).not.toContain(KEY);

  await box.check();
  await expect(page.getByText("written to the file as plain text")).toBeVisible();
  const withKeys = await exportJson(page);
  expect(withKeys.json.apiKeysIncluded).toBe(true);
  expect(withKeys.json.ai.providers[0].apiKey).toBe(KEY);
  // No dialog in between: exactly one download per click.
  await expect(page.getByRole("dialog", { name: "Include API keys?" })).toHaveCount(0);
});

test("import restores settings and AI providers; keys stay when the file has none", async ({ page }) => {
  await setup(page, KEY);
  const exported = await exportJson(page);
  // Change things after the export.
  await page.getByTestId("set-name").fill("Someone Else");
  await page.getByTestId("set-theme-light").check();
  await page.evaluate(() => {
    const ai = JSON.parse(localStorage.getItem("pdf-reviewer:ai")!);
    ai.explore = true;
    localStorage.setItem("pdf-reviewer:ai", JSON.stringify(ai));
  });

  await importFile(page, exported.path);
  const confirm = page.getByRole("dialog", { name: "Import settings?" });
  await expect(confirm).toContainText("AI providers: Claude.");
  await expect(confirm).toContainText("keep their keys");
  await confirm.getByRole("button", { name: "Import", exact: true }).click();
  await expect(confirm).toHaveCount(0);

  await expect(page.getByTestId("set-name")).toHaveValue("J. Doe");
  await expect(page.getByTestId("set-theme-dark")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const ai = await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai")!));
  expect(ai.providers[0].apiKey).toBe(KEY);
  expect(ai.explore).toBe(false);

  // Survives a reload.
  await page.reload();
  await openSettingsDialog(page);
  await expect(page.getByTestId("set-name")).toHaveValue("J. Doe");
});

test("import: a file with keys stores them; cancel changes nothing; other files are refused", async ({ page }) => {
  await setup(page, null);
  const exp = { format: "pdf-reviewer-settings", version: 1, apiKeysIncluded: true, settings: { reviewerName: "From File" }, ai: { providers: [{ ...PROVIDER, apiKey: KEY }], defaultId: "p1" } };
  const file = { name: "s.json", buffer: Buffer.from(JSON.stringify(exp)) };

  await importFile(page, file);
  const confirm = page.getByRole("dialog", { name: "Import settings?" });
  await expect(confirm).toContainText("The file contains API keys");
  await expect(confirm.getByTestId("import-missing")).toContainText("theme");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("set-name")).toHaveValue("J. Doe");

  await importFile(page, file);
  await confirm.getByRole("button", { name: "Import anyway" }).click();
  await expect(page.getByTestId("set-name")).toHaveValue("From File");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai")!).providers[0].apiKey)).toBe(KEY);
  // The key box now appears for export.
  await expect(page.getByTestId("set-export-keys")).toBeVisible();

  await importFile(page, { name: "notes.json", buffer: Buffer.from('{"hello":1}') });
  const err = page.getByRole("dialog", { name: "Cannot import settings" });
  await expect(err).toContainText("notes.json is not a PDF Reviewer settings file.");
  await err.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("set-name")).toHaveValue("From File");
});

test("import from another version: lists unknown and missing fields, asks, keeps missing ones as they are", async ({ page }) => {
  await setup(page, null);
  await page.getByTestId("set-theme-light").check();
  const exported = await exportJson(page);
  expect(exported.json.appVersion).toMatch(/^\d+\.\d+\.\d+$/);
  const file = exported.json;
  file.appVersion = "0.1.0";
  file.settings.reviewerName = "From File";
  file.settings.futureOption = 3;
  delete file.settings.theme;
  // The file has no theme: change it here so we can see it is kept.
  await page.getByTestId("set-theme-dark").check();

  await importFile(page, { name: "old.json", buffer: Buffer.from(JSON.stringify(file)) });
  const confirm = page.getByRole("dialog", { name: "Import settings?" });
  await expect(confirm.getByTestId("import-diff")).toContainText("exported by version 0.1.0");
  await expect(confirm.getByTestId("import-unknown")).toContainText("futureOption");
  await expect(confirm.getByTestId("import-missing")).toContainText("theme");
  await expect(confirm.getByTestId("import-missing")).not.toContainText("reviewerName");
  // Cancel keeps everything.
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("set-name")).toHaveValue("J. Doe");

  await importFile(page, { name: "old.json", buffer: Buffer.from(JSON.stringify(file)) });
  await confirm.getByRole("button", { name: "Import anyway" }).click();
  await expect(page.getByTestId("set-name")).toHaveValue("From File");
  await expect(page.getByTestId("set-theme-dark")).toBeChecked();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings")!).futureOption)).toBeUndefined();
});

test("import of a matching file shows no difference block", async ({ page }) => {
  await setup(page, null);
  const exported = await exportJson(page);
  await importFile(page, exported.path);
  const confirm = page.getByRole("dialog", { name: "Import settings?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId("import-diff")).toHaveCount(0);
  await expect(confirm.getByRole("button", { name: "Import", exact: true })).toBeVisible();
});
