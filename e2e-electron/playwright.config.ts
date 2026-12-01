import { defineConfig } from "@playwright/test";

// Electron shell E2E (§12.8 E1-E2), separate from the web suite (playwright.config.ts, testDir e2e/).
// Prerequisites: `npm run build` (web) and `node apps/electron/scripts/build.mjs` — or `npm run e2e:electron`,
// which does both. Each test launches the unpackaged shell with its own throwaway profile directory.
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 2,
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "../playwright-report-electron" }]] : "list",
  outputDir: "../test-results/electron",
  use: { trace: "retain-on-failure" },
});
