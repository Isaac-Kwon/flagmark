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
