import { describe, expect, it } from "vitest";
import { bugReportUrl } from "../src/about/issueReport";

describe("bugReportUrl", () => {
  const env = { app: "browser", webVersion: "0.21.0", commit: null, language: "ko", screen: "1920x1080" };

  it("targets the bug report form with pretty JSON environment", () => {
    const u = new URL(bugReportUrl(env));
    expect(u.origin + u.pathname).toBe("https://github.com/Isaac-Kwon/pdf-reviewer/issues/new");
    expect(u.searchParams.get("template")).toBe("bug_report.yml");
    const e = u.searchParams.get("environment")!;
    expect(e).toBe(JSON.stringify(env, null, 2));
    expect(e).not.toContain("```");
  });

  it("stays bounded for a huge user agent", () => {
    expect(bugReportUrl({ ...env, userAgent: "x".repeat(20000) }).length).toBeLessThan(6000);
  });
});
