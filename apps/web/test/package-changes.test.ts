import { describe, expect, it } from "vitest";
import { runtimePackages, shellPackages, webPackages } from "../../../scripts/package-inventory.mjs";
import { diffPackages, parsePackageList } from "../src/pwa/packages";
import { parseReleaseManifest } from "../../electron/src/manifestCheck";

const lock = {
  packages: {
    "": { name: "root" },
    "apps/web": { name: "@x/web", dependencies: { a: "^1", "@s/b": "^2", core: "*" } },
    "node_modules/core": { resolved: "packages/core", link: true },
    "packages/core": { name: "core", dependencies: { c: "^1" } },
    "node_modules/a": { version: "1.0.0", dependencies: { c: "^2", d: "^1" }, optionalDependencies: { opt: "^1" }, peerDependencies: { p: "*", q: "*" }, peerDependenciesMeta: { q: { optional: true } } },
    "node_modules/a/node_modules/c": { version: "2.0.0" },
    "node_modules/c": { version: "1.5.0" },
    "node_modules/d": { version: "1.0.0", dependencies: { a: "^1" } },
    "node_modules/@s/b": { version: "2.1.0" },
    "node_modules/p": { version: "3.0.0" },
    "node_modules/q": { version: "9.9.9" },
    "node_modules/opt": { version: "1.0.0", optional: true },
    "node_modules/electron": { version: "45.0.0", dependencies: { "@electron/get": "^2" } },
    "node_modules/@electron/get": { version: "2.0.0" },
  },
};

describe("package inventory (scripts/package-inventory.mjs)", () => {
  it("walks dependencies with node_modules resolution, follows workspace links, skips optional deps", () => {
    expect(runtimePackages(lock, "apps/web", ["a", "@s/b", "core"])).toEqual([
      "@s/b@2.1.0",
      "a@1.0.0",
      "c@1.5.0", // via the linked workspace package (not listed itself)
      "c@2.0.0", // nested under a
      "d@1.0.0",
      "p@3.0.0", // required peer; optional peer q and optionalDependencies opt are left out
    ]);
  });

  it("lists leaves without walking them", () => {
    expect(runtimePackages(lock, "apps/web", ["electron"], ["electron"])).toEqual(["electron@45.0.0"]);
  });

  it("fails on a dependency missing from the lockfile", () => {
    expect(() => runtimePackages(lock, "apps/web", ["nope"])).toThrow(/not in package-lock/);
  });

  it("reads the real lockfile for the web app and the shell", () => {
    const web = webPackages();
    expect(web.some((p) => p.startsWith("preact@"))).toBe(true);
    expect(web.some((p) => p.startsWith("vite@"))).toBe(false); // build tools are not shipped
    expect(parsePackageList(web)).toEqual(web);
    const shell = shellPackages();
    expect(shell.some((p) => p.startsWith("electron@"))).toBe(true);
    expect(shell.some((p) => p.startsWith("@electron/get@"))).toBe(false);
  });
});

describe("package diff (update modal)", () => {
  it("reports added, removed and re-versioned packages by name", () => {
    const d = diffPackages(["a@1.0.0", "@s/b@2.0.0", "c@1.0.0", "c@2.0.0", "same@1.0.0"], ["@s/b@2.1.0", "c@2.0.0", "new@0.1.0", "same@1.0.0"]);
    expect(d).toEqual([
      { name: "@s/b", from: ["2.0.0"], to: ["2.1.0"] },
      { name: "a", from: ["1.0.0"], to: [] },
      { name: "c", from: ["1.0.0", "2.0.0"], to: ["2.0.0"] },
      { name: "new", from: [], to: ["0.1.0"] },
    ]);
  });

  it("is empty when nothing changed and null when a list is unknown", () => {
    expect(diffPackages(["a@1.0.0"], ["a@1.0.0"])).toEqual([]);
    expect(diffPackages(null, ["a@1.0.0"])).toBeNull();
    expect(diffPackages(["a@1.0.0"], undefined)).toBeNull();
  });

  it("rejects malformed lists", () => {
    expect(parsePackageList(["a@1.0.0", "@scope/x@2.0.0-beta.1"])).toEqual(["a@1.0.0", "@scope/x@2.0.0-beta.1"]);
    expect(parsePackageList(["a"])).toBeNull();
    expect(parsePackageList(["<img src=x>@1"])).toBeNull();
    expect(parsePackageList("a@1.0.0")).toBeNull();
    expect(parsePackageList([1])).toBeNull();
  });

  it("the shell's manifest parser keeps a valid list and drops an invalid one", () => {
    const base = {
      app: "pdf-reviewer",
      channel: "web",
      version: "1.0.0",
      build: "abc",
      released: "2026-12-02",
      minShell: 1,
      notes: [],
      files: [{ path: "index.html", sha256: "0".repeat(64), size: 1, gz: 1 }],
    };
    const bytes = (m: object) => new TextEncoder().encode(JSON.stringify(m));
    const ok = parseReleaseManifest(bytes({ ...base, packages: ["a@1.0.0"] }));
    expect(ok.ok && ok.manifest.packages).toEqual(["a@1.0.0"]);
    const bad = parseReleaseManifest(bytes({ ...base, packages: ["bad"] }));
    expect(bad.ok && bad.manifest.packages).toBeUndefined();
  });
});
