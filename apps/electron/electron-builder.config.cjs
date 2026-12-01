// electron-builder configuration for the PDF Reviewer shell (spec §12.4 "빌드 대상", "코드 서명").
// Run from apps/electron after `node scripts/build.mjs`:
//   npx electron-builder --config electron-builder.config.cjs --publish never [--win|--mac|--linux] [--dir]
//
// Code signing is OPTIONAL and driven by environment variables (GitHub secrets in .github/workflows/release-shell.yml).
// Without them the installers are built unsigned (see README: SmartScreen / Gatekeeper warnings, no macOS auto-update).
//   Windows (Azure Trusted Signing): AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET +
//     AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_PROFILE, AZURE_SIGNING_PUBLISHER
//   macOS (Developer ID + notarization): CSC_LINK, CSC_KEY_PASSWORD + APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID
const { version: electronVersion } = require("electron/package.json");

const env = process.env;
const azure =
  env.AZURE_SIGNING_ENDPOINT && env.AZURE_SIGNING_ACCOUNT && env.AZURE_SIGNING_PROFILE && env.AZURE_CLIENT_ID
    ? {
        endpoint: env.AZURE_SIGNING_ENDPOINT,
        codeSigningAccountName: env.AZURE_SIGNING_ACCOUNT,
        certificateProfileName: env.AZURE_SIGNING_PROFILE,
        publisherName: env.AZURE_SIGNING_PUBLISHER || "Minjae Isaac Kwon",
      }
    : null;
const macSign = !!env.CSC_LINK;
const macNotarize = macSign && !!(env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID);
const winArm64 = env.PDF_REVIEWER_WIN_ARM64 === "1";

/** @type {import("electron-builder").Configuration} */
module.exports = {
  appId: "dev.isaack.pdfreviewer",
  productName: "PDF Reviewer",
  copyright: "Copyright (c) 2026 Minjae Isaac Kwon",
  electronVersion,
  directories: { output: "release", buildResources: "build-resources" },
  // main.js / preload.js are self-contained bundles: no node_modules in the package.
  files: ["dist/**", "!dist/web/**", "package.json"],
  extraResources: [
    // Embedded web layer (resources/web), served through app:// (src/protocol.ts).
    { from: "dist/web", to: "web" },
    // Licenses (§12.7): third-party notices of the web app next to the app's own MIT license.
    // Electron's LICENSE and LICENSES.chromium.html are copied into the app directory by electron-builder.
    { from: "dist/web/THIRD_PARTY_NOTICES.txt", to: "THIRD_PARTY_NOTICES.txt" },
    { from: "../../LICENSE", to: "LICENSE.txt" },
  ],
  asar: true,
  npmRebuild: false,
  icon: "../web/public/icons/512.png",
  // Stable names (no spaces): latest*.yml and the download page refer to them.
  artifactName: "PDF-Reviewer-${version}-${os}-${arch}.${ext}",
  fileAssociations: [{ ext: "pdf", name: "PDF Document", description: "PDF document", mimeType: "application/pdf", role: "Viewer" }],
  // Only used to write app-update.yml (electron-updater feed); CI uploads with `--publish never` + a release job.
  publish: [{ provider: "github", owner: "Isaac-Kwon", repo: "pdf-reviewer", releaseType: "release" }],

  win: {
    target: [{ target: "nsis", arch: winArm64 ? ["x64", "arm64"] : ["x64"] }],
    ...(azure ? { azureSignOptions: azure } : {}),
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: "PDF-Reviewer-Setup-${version}.${ext}",
  },

  mac: {
    // One job builds both architectures so latest-mac.yml lists both (§12.6).
    target: [
      { target: "dmg", arch: ["arm64", "x64"] },
      { target: "zip", arch: ["arm64", "x64"] },
    ],
    category: "public.app-category.productivity",
    hardenedRuntime: macSign,
    // null = do not look for a signing identity (unsigned build when no certificate secret is configured).
    identity: macSign ? undefined : null,
    notarize: macNotarize,
  },
  dmg: { artifactName: "PDF-Reviewer-${version}-mac-${arch}.${ext}" },

  linux: {
    target: [{ target: "AppImage", arch: ["x64"] }],
    category: "Office",
    mimeTypes: ["application/pdf"],
    synopsis: "Review PDFs with page-by-page Markdown notes",
  },
};
