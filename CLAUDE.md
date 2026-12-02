# PDF Reviewer — agent rules

Spec: docs/INITIAL_PROMPT.md (Korean). Code comments and commit messages in English.

## Privacy (hard rule)
- `samples/private/` contains the owner's PERSONAL documents. Never commit them, never copy them (or any
  text, page image, hash, line snapshot or excerpt derived from them) into the repo, fixtures, test snapshots,
  logs, artifacts, CI, issues, or any external service. Do not open them unless the owner explicitly asks.
- `samples/` as a whole is git-ignored local material. Tests that run in CI must use `fixtures/` only.

## Working rules
- Run unit tests with `npm test -- <path>` (scripts/vitest.mjs normalizes the Windows drive-letter case;
  plain `npx vitest` from a lowercase `c:\` cwd fails).
- Before Playwright: `npm run build`; kill stale `vite preview` on :4173 (Playwright reuses an existing server).
- UI strings go through `t(key, englishFallback)`; after adding strings run `node scripts/i18n-extract.mjs`
  and add translations for ko/ja/zh/de/fr/it/es/pt (`npm run i18n:check`). The review output format never uses t().
- Don't add a lockfile-changing dependency without running `npm install` so `npm ci` in CI stays valid.
- Known refactoring candidates (similar implementations, theme CSS, large modules) are listed in
  docs/MAINTENANCE.md. When you work in one of those areas, check whether the cleanup fits into that change.

## Versioning (every change ships with a version bump)
- A commit that changes what users get bumps the version of each component it touches, in the same commit
  (semver, 0.x: new feature → minor, fix or small tweak → patch). Tests/docs/CI-only commits don't bump.
- Web app: `apps/web/package.json` `version`, the `apps/web` entry in `package-lock.json`, and a new top entry in
  `apps/web/release-notes.json` (`version`, `date`, user-facing `en` + `ko`). Desktop shell: `apps/electron/package.json`
  + its lockfile entry. reviewable-merge: `packages/merge/package.json` + lockfile entry. reviewable.sty: the
  `\ProvidesPackage{reviewable}[<date> v<version> …]` line. Details: docs/RELEASING.md.
- Other sessions bump concurrently: re-read the current version right before committing and bump from it; never
  reuse or lower a version already on `main`.
