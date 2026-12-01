import { test as base, expect } from "@playwright/test";

/**
 * Shared fixture: every page records CSP violations and console errors, and the test fails at the end
 * if any occurred (spec 11 C1-9). Tests may call `allowConsoleError(pattern)` for expected errors.
 */
export const test = base.extend<{ issues: { csp: string[]; errors: string[]; allow: RegExp[] } }>({
  issues: [
    async ({ context, page }, use) => {
      const issues = { csp: [] as string[], errors: [] as string[], allow: [] as RegExp[] };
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
