import { test as base, expect } from "@playwright/test";

/**
 * Shared fixture: every page records CSP violations and console errors, and the test fails at the end
 * if any occurred (spec 11 C1-9). Tests may call `allowConsoleError(pattern)` for expected errors.
 */
export const test = base.extend<{
  issues: { csp: string[]; errors: string[]; allow: RegExp[] };
  /** Emulated iPhone / iPad pages run as the Home Screen app unless this is true (then: a Safari tab). */
  iosBrowserTab: boolean;
  homeScreenApp: void;
}>({
  iosBrowserTab: [false, { option: true }],
  // An iPhone / iPad browser tab only shows the Home Screen install steps (onboarding/InstallGate), so device
  // emulation (iOS user agent) behaves like the installed app by default.
  homeScreenApp: [
    async ({ context, iosBrowserTab }, use) => {
      if (!iosBrowserTab) {
        await context.addInitScript(() => {
          Object.defineProperty(Navigator.prototype, "standalone", { configurable: true, get: () => true });
        });
      }
      await use();
    },
    { auto: true },
  ],
  issues: [
    async ({ context, page }, use) => {
      const issues = { csp: [] as string[], errors: [] as string[], allow: [] as RegExp[] };
      // The About dialog's GitHub star button (an iframe from ghbtns.com): stubbed so tests stay offline and its
      // star-count request to api.github.com (rate limited) cannot add console errors. The CSP frame-src still applies.
      await context.route("https://ghbtns.com/**", (r) =>
        r.fulfill({ contentType: "text/html", body: "<!doctype html><title>star</title><a href='#'>Star</a>" }),
      );
      await context.exposeBinding("__reportCsp", (_src, msg: string) => void issues.csp.push(msg));
      await context.addInitScript(() => {
        addEventListener("securitypolicyviolation", (e) => {
          const w = window as unknown as { __reportCsp?: (m: string) => void };
          w.__reportCsp?.(`${e.violatedDirective} blocked ${e.blockedURI} (${e.sourceFile}:${e.lineNumber})`);
        });
      });
      page.on("console", (m) => {
        if (m.type() === "error") issues.errors.push(m.text());
      });
      page.on("pageerror", (e) => issues.errors.push(`pageerror: ${e.message}`));
      await use(issues);
      expect(issues.csp, "CSP violations").toEqual([]);
      expect(
        issues.errors.filter((e) => !issues.allow.some((r) => r.test(e))),
        "console errors",
      ).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
