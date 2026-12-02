# Releasing the web app / 웹 앱 릴리스

[English](#english) · [한국어](#한국어)

## English

### How a release reaches users

1. **Version and notes.** The web version is `apps/web/package.json` → `version`. Release notes live in
   `apps/web/release-notes.json`, newest first, one entry per version, bilingual:
   ```json
   [{ "version": "0.3.0", "date": "2026-12-15", "en": "What changed…", "ko": "바뀐 점…" }]
   ```
   The build keeps the latest 10 entries. The update modal shows the notes of every version between the
   user's version and the new one, in Korean when the UI is Korean and in English otherwise (text only).
2. **Build.** `npm run build` writes `apps/web/dist/` including `release-manifest.json`
   (`app, channel, version, build, released, commit?, minShell, notes, packages, files[{path, sha256, size, gz}]`).
   `packages` is the sorted list (`name@version`) of npm packages the release ships: apps/web `dependencies`
   with their transitive dependencies, read from `package-lock.json` by `scripts/package-inventory.mjs`
   (optional dependencies and build tools are left out). The same list is compiled into the app
   (`__APP_PACKAGES__`), so the update modal shows **Package changes** (added / updated / removed) between the
   running release and the new one before the user installs it. The desktop shell does the same for its own
   packages (Electron + what `apps/electron/scripts/build.mjs` bundles): its list is in `build-info.json`, and
   `release-shell.yml` uploads `shell-packages.json` as a Release asset that older shells read when they check.
   Print a list by hand with `node scripts/package-inventory.mjs [web|shell]`.
   `build` is a content hash of all files except `index.html`; it is also stamped into
   `<meta name="app-build">`. `released` = `RELEASE_DATE` env, else the note's `date`, else today (UTC).
   `build` is not a git commit: identical output from two commits has the same `build` (no update shown).
   `commit` (optional) is the git SHA of the build (`GITHUB_SHA` in Actions, else `git rev-parse HEAD`),
   stamped into `<meta name="app-commit">` and shown in Help ▸ About; it plays no part in update checks.
   When the secret `WEB_SIGNING_KEY` is set (ed25519 private key, PEM or base64 PKCS#8 DER), the build also
   writes `release-manifest.json.sig` (base64 signature of the exact manifest bytes). Generate a key with:
   ```sh
   node -e "const {generateKeyPairSync}=require('crypto');const k=generateKeyPairSync('ed25519');console.log(k.privateKey.export({format:'pem',type:'pkcs8'}));console.log(k.publicKey.export({format:'pem',type:'spki'}))"
   ```
   Store the private key as the repository secret `WEB_SIGNING_KEY`; the public key goes into the Electron
   shell later (§12.4). Never commit the private key.
3. **Deploy.** `.github/workflows/pages.yml` deploys on every push to `main`, on `web-v*` tags and on manual
   dispatch. Before uploading, `scripts/pages-retain.mjs` downloads the live site's `release-manifest.json`
   and copies the live release's files that the new build lacks into the artifact (SHA-256 verified), so
   windows still running the previous release can load their lazy chunks. The site therefore always holds
   the files of the latest two releases. An empty site, a 404 or a live C1 build never fails the deploy.
4. **Users.** Installed apps check `release-manifest.json` at start-up, on window focus (at most every 6 h)
   and from "Check for updates". A higher `version`, or the same version with a different `build`, shows the
   **Update** button. Nothing is downloaded or reloaded without the user's click.

### Recommended flow

- Everyday pushes to `main` deploy as before. Users see them as "same version, new build" updates without
  notes. That is fine for small fixes.
- For a user-visible release:
  1. bump `apps/web/package.json` `version` (and the `apps/web` entry in `package-lock.json`),
  2. add the bilingual entry on top of `apps/web/release-notes.json`,
  3. merge to `main` (this deploys), then optionally tag `web-v<version>` (e.g. `web-v0.3.0`).
     The tag job fails if the tag does not match `package.json`. Do **not** create a GitHub Release for web
     tags: Releases are reserved for the Electron shell (`v*`, §12.6).
- Note: the `github-pages` environment allows deployments from the default branch only by default. To deploy
  from tags, add `web-v*` and `sty-v*` tag rules under Settings → Environments → github-pages, or rely on the `main` push.

### LaTeX add-on releases (`sty-v*`, `merge-v*`)

Neither creates a GitHub Release (Releases are only for the Electron shell, tag `v*`).

- **reviewable.sty** (`sty-v<version>`). The version is the `ProvidesPackage{reviewable}[… v<version> …]` line in
  `latex/reviewable/reviewable.sty`. Bump it (and the date), merge, then tag `sty-v<version>`; the tag
  deploys Pages (`pages.yml`), failing if it differs from the `.sty` version. Every Pages deploy (any push to
  `main`, `web-v*`, `sty-v*`) also builds `latex/reviewable/build-zip.mjs` into the artifact:
  `/pdf-reviewer/latex/reviewable-<version>.zip`, `latest.zip` and `index.json`. Because Pages replaces the whole
  site, `scripts/pages-retain-latex.mjs` first downloads every archive listed in the live `latex/index.json`
  (SHA-256 verified) and re-publishes it, so old versions stay downloadable; `latest.zip` is always the highest
  version. Archives are reproducible, so republishing an unchanged version does not change it.
- **reviewable-merge** (`merge-v<version>`). Bump `packages/merge/package.json` `version`, merge, tag
  `merge-v<version>`. `.github/workflows/release-merge.yml` checks the tag, runs `npm ci`, the merge tests and the
  build, then `npm publish -w packages/merge --access public --provenance`.
- **CI.** `.github/workflows/tex.yml` installs TeX Live (cached) and runs the merge tests and
  `node latex/reviewable/test/run-tests.mjs` when `latex/**`, `packages/merge/**` or `packages/core/**` change.

### Secrets and repository settings

| Name | Used by | Purpose |
| --- | --- | --- |
| `NPM_TOKEN` (secret) | `release-merge.yml` | npm automation token with publish rights for `reviewable-merge` |
| `WEB_SIGNING_KEY` (secret, optional) | `pages.yml` | ed25519 key that signs `release-manifest.json` |
| Electron code-signing secrets (optional) | shell release workflow | documented with the shell release |

Settings → Pages: source "GitHub Actions". Settings → Environments → `github-pages`: besides `main`, allow the tag
rules `web-v*` and `sty-v*` (otherwise tag-triggered deploys are rejected; the `main` push still deploys).

### Checks

- `node scripts/check-hash-stability.mjs` (also in CI) builds twice, the second time with a one-line app
  change, and fails if any `assets/vendor-*` chunk or `pdfjs/` file changes hash.
- `npx playwright test e2e/update.spec.ts` simulates a new release with route interception: badge, modal
  sizes, download, reload restore, interrupted download, two consecutive updates (cleanup), boot failure
  rollback, and multi-window sessions.

### How the update works (summary of §12.3)

- Files are stored once by content in Cache Storage `pdf-reviewer-assets` (`<base>__blob/<sha256>`).
  IndexedDB `pdf-reviewer-app` holds one record per release (`version+build` → `path → {sha256,size,gz}`) and
  the active pointer. The service worker (`apps/web/public/sw.js`, small and version-agnostic) answers every
  request from the active release (navigations get `index.html`), and serves hashed chunks of other
  recorded releases to windows still running them. Misses go to the network.
- Update = download the missing hashes (page side, streamed, SHA-256 verified, one retry, cancellable) →
  **Reload**: windows of the same review session (main + detached pane window) flush notes, the main window
  stashes the PDF in OPFS (IndexedDB fallback), the pointer switches, those windows reload and restore the
  PDF, page and notes. Other sessions only get "New version ready".
- The new release must report "booted"; otherwise the worker rolls the pointer back after 15 s, reloads the
  window and the previous release explains what happened. Unused releases (not active, not previous, not
  open in any window) and unreferenced blobs are deleted after a successful boot.
- A window loaded from the network instead (hard reload, Ctrl+Shift+R) runs the live release while the
  pointer still names the old one. Its start-up check then downloads that release quietly and makes it active
  (already booted, no rollback window), so normal reloads and popups stay on it.
- Popups (detached pane, full view, new document window) open with `?pr-rel=<opener's release>`; the worker
  serves exactly that release, or the network (revalidated) when it does not have it. The page drops the
  parameter at start. A secondary window whose main window runs another release (main heartbeat carries it)
  reloads into main's release once main holds the document, at most once per target release.
- "booted" is sent as soon as the app has started, before a stashed PDF is restored, so a large PDF cannot
  exceed the 15 s boot window and trigger a false rollback.
- `sw.js` itself rarely changes. When it does, the new worker installs without downloading anything, waits,
  and is activated (`skipWaiting`) when the user reloads into the new release. A new `sw.js` must keep
  reading the IndexedDB schema above (`DB_VERSION` 1).

## 한국어

### 릴리스가 사용자에게 가는 길

1. **버전과 노트.** 웹 버전은 `apps/web/package.json`의 `version`이다. 릴리스 노트는
   `apps/web/release-notes.json`에 최신순으로, 버전마다 영어/한국어를 함께 적는다.
   ```json
   [{ "version": "0.3.0", "date": "2026-12-15", "en": "What changed…", "ko": "바뀐 점…" }]
   ```
   빌드는 최근 10개만 남긴다. 업데이트 모달은 사용자 버전과 새 버전 사이의 모든 노트를 보여 준다(UI가
   한국어면 한국어, 아니면 영어, 텍스트만).
2. **빌드.** `npm run build`가 `apps/web/dist/`와 `release-manifest.json`
   (`app, channel, version, build, released, commit?, minShell, notes, packages, files[{path, sha256, size, gz}]`)을 만든다.
   `packages`는 릴리스에 실제로 들어가는 npm 패키지 목록(`name@version`, 정렬)이다. apps/web `dependencies`와
   그 하위 의존성을 `scripts/package-inventory.mjs`가 `package-lock.json`에서 읽는다(optional 의존성과 빌드 도구 제외).
   같은 목록이 앱에도 컴파일되어(`__APP_PACKAGES__`) 업데이트 창이 설치 전에 지금 버전과 새 버전 사이의
   **패키지 변경**(추가/업데이트/삭제)을 보여 준다. 데스크톱 셸도 자기 패키지(Electron + `apps/electron/scripts/build.mjs`가
   번들하는 것)에 대해 똑같이 한다. 목록은 `build-info.json`에 들어가고, `release-shell.yml`이 `shell-packages.json`을
   Release 에셋으로 올려 이전 셸이 확인할 때 읽는다. 직접 보려면 `node scripts/package-inventory.mjs [web|shell]`.
   `build`는 `index.html`을 뺀 모든 파일의 내용 해시이고 `<meta name="app-build">`에도 들어간다.
   `build`는 git 커밋 해시가 아니다(두 커밋의 결과물이 같으면 `build`도 같고 업데이트로 뜨지 않는다).
   `commit`(선택)은 빌드한 git SHA(Actions는 `GITHUB_SHA`, 그 외 `git rev-parse HEAD`)로
   `<meta name="app-commit">`에 들어가고 도움말 ▸ 정보에 표시된다. 업데이트 판정에는 쓰지 않는다.
   `released`는 환경 변수 `RELEASE_DATE`, 없으면 노트의 `date`, 없으면 오늘(UTC)이다.
   시크릿 `WEB_SIGNING_KEY`(ed25519 개인키, PEM 또는 base64 PKCS#8 DER)가 있으면
   `release-manifest.json.sig`(매니페스트 바이트의 base64 서명)도 만든다. 키 생성 명령은 위 영어 절 참고.
   개인키는 저장소 시크릿에만 두고 커밋하지 않는다. 공개키는 나중에 Electron 셸에 넣는다(§12.4).
3. **배포.** `.github/workflows/pages.yml`이 `main` push, `web-v*` 태그, 수동 실행 때 배포한다.
   업로드 전에 `scripts/pages-retain.mjs`가 현재 사이트의 `release-manifest.json`을 받아, 새 빌드에 없는
   현재 릴리스의 파일을 SHA-256 확인 후 산출물에 복사한다. 그래서 이전 릴리스로 열려 있는 창도 지연 로드
   청크를 받을 수 있고, 사이트에는 항상 최근 두 릴리스의 파일이 있다. 사이트가 비어 있거나 404이거나 C1
   빌드여도 배포는 실패하지 않는다.
4. **사용자.** 설치된 앱은 시작 시, 창 포커스 시(최소 6시간 간격), "업데이트 확인"에서
   `release-manifest.json`을 확인한다. 더 높은 `version`이거나 같은 버전의 다른 `build`이면 **업데이트**
   버튼이 뜬다. 사용자가 누르기 전에는 받지도, 새로 고침하지도 않는다.

### 권장 흐름

- 평소의 `main` push는 지금처럼 배포된다. 사용자에게는 "같은 버전, 새 빌드" 업데이트(노트 없음)로 보인다.
  작은 수정에는 이것으로 충분하다.
- 사용자에게 알릴 릴리스는:
  1. `apps/web/package.json`의 `version`을 올리고(`package-lock.json`의 `apps/web` 항목도),
  2. `apps/web/release-notes.json` 맨 위에 영어/한국어 항목을 추가하고,
  3. `main`에 병합한다(이때 배포). 필요하면 `web-v<버전>` 태그를 붙인다(예: `web-v0.3.0`).
     태그가 `package.json`과 다르면 job이 실패한다. 웹 태그로 GitHub Release를 만들지 **않는다**
     (Release는 Electron 셸 `v*` 전용, §12.6).
- 참고: `github-pages` 환경은 기본적으로 기본 브랜치에서만 배포를 허용한다. 태그에서 배포하려면
  Settings → Environments → github-pages에 `web-v*`, `sty-v*` 태그 규칙을 추가하거나 `main` push 배포를 쓴다.

### LaTeX 애드온 릴리스 (`sty-v*`, `merge-v*`)

둘 다 GitHub Release를 만들지 않는다(Release는 Electron 셸 `v*` 전용).

- **reviewable.sty** (`sty-v<버전>`). 버전은 `latex/reviewable/reviewable.sty`의
  `ProvidesPackage{reviewable}[… v<버전> …]` 줄이다. 버전(과 날짜)을 올리고 병합한 뒤 `sty-v<버전>` 태그를
  붙이면 Pages가 배포되며(`pages.yml`), `.sty` 버전과 다르면 실패한다. 모든 Pages 배포(`main` push,
  `web-v*`, `sty-v*`)는 `latex/reviewable/build-zip.mjs`로 산출물에 `/pdf-reviewer/latex/reviewable-<버전>.zip`,
  `latest.zip`, `index.json`을 넣는다. Pages는 사이트 전체를 교체하므로 `scripts/pages-retain-latex.mjs`가 먼저
  현재 사이트의 `latex/index.json`에 있는 모든 아카이브를 받아(SHA-256 확인) 다시 올려, 이전 버전도 계속
  내려받을 수 있다. `latest.zip`은 항상 가장 높은 버전이다. 아카이브는 재현 가능해서 같은 버전을 다시
  배포해도 바뀌지 않는다.
- **reviewable-merge** (`merge-v<버전>`). `packages/merge/package.json`의 `version`을 올리고 병합한 뒤
  `merge-v<버전>` 태그를 붙인다. `.github/workflows/release-merge.yml`이 태그를 확인하고 `npm ci`, merge
  테스트, 빌드 후 `npm publish -w packages/merge --access public --provenance`를 실행한다.
- **CI.** `.github/workflows/tex.yml`은 `latex/**`, `packages/merge/**`, `packages/core/**`가 바뀔 때 TeX Live(캐시)를
  설치하고 merge 테스트와 `node latex/reviewable/test/run-tests.mjs`를 실행한다.

### 시크릿과 저장소 설정

| 이름 | 사용처 | 용도 |
| --- | --- | --- |
| `NPM_TOKEN` (시크릿) | `release-merge.yml` | `reviewable-merge` 게시 권한이 있는 npm automation 토큰 |
| `WEB_SIGNING_KEY` (시크릿, 선택) | `pages.yml` | `release-manifest.json`에 서명하는 ed25519 키 |
| Electron 코드 서명 시크릿 (선택) | 셸 릴리스 워크플로 | 셸 릴리스 문서에 있음 |

Settings → Pages: 소스는 "GitHub Actions". Settings → Environments → `github-pages`: `main` 외에 태그 규칙
`web-v*`, `sty-v*`를 허용해야 태그 배포가 거부되지 않는다(`main` push 배포는 그대로 동작).

### 검사

- `node scripts/check-hash-stability.mjs`(CI에도 있음): 두 번 빌드하되 두 번째는 앱 코드 한 줄을 바꿔,
  `assets/vendor-*` 청크나 `pdfjs/` 파일의 해시가 바뀌면 실패한다.
- `npx playwright test e2e/update.spec.ts`: 경로 가로채기로 새 릴리스를 흉내 내어 배지, 모달 용량,
  다운로드, 새로 고침 후 복원, 중단된 다운로드, 연속 두 번 업데이트(정리), 부팅 실패 롤백, 여러 창
  세션을 확인한다.

### 동작 요약 (§12.3)

- 파일 본문은 Cache Storage `pdf-reviewer-assets`에 내용 주소(`<base>__blob/<sha256>`)로 한 번만 저장한다.
  IndexedDB `pdf-reviewer-app`에는 릴리스별 기록(`version+build` → `path → {sha256,size,gz}`)과 활성
  포인터가 있다. service worker(`apps/web/public/sw.js`, 작고 버전 무관)는 활성 릴리스로 응답하고(내비게이션은
  `index.html`), 이전 릴리스로 열린 창에는 그 릴리스의 해시 청크를 준다. 없으면 네트워크로 간다.
- 업데이트 = 없는 해시만 받기(페이지에서, 스트림 진행률, SHA-256 확인, 1회 재시도, 취소 가능) →
  **새로 고침**: 같은 리뷰 세션의 창(메인 + 분리 창)이 메모를 flush하고, 메인 창이 PDF를 OPFS(없으면
  IndexedDB)에 임시 저장하고, 포인터를 바꾼 뒤 그 창들만 새로 고침해 PDF, 페이지, 메모를 복원한다.
  다른 세션의 창에는 "새 버전 준비됨"만 뜬다.
- 새 릴리스가 "booted"를 보내지 않으면 15초 뒤 service worker가 포인터를 되돌리고 창을 새로 고친다.
  이전 릴리스가 무슨 일이 있었는지 알려 준다. 부팅에 성공하면, 활성도 직전도 아니고 어떤 창도 쓰지 않는
  릴리스 기록과 참조되지 않는 blob을 지운다.
- 강력 새로 고침(Ctrl+Shift+R)처럼 네트워크에서 직접 열린 창은 라이브 릴리스로 돌지만 포인터는 이전 릴리스에
  남아 있다. 이 창은 시작 시 확인에서 그 릴리스를 조용히 받아 활성으로 삼는다(이미 부팅했으므로 롤백 대기 없음).
  그래서 이후 일반 새로 고침과 팝업도 그 릴리스로 열린다.
- 팝업(분리 창, 전체 보기 창, 새 문서 창)은 `?pr-rel=<연 창의 릴리스>`로 열린다. service worker는 정확히 그
  릴리스로 응답하고, 없으면 네트워크(재검증)로 간다. 페이지는 시작하면서 이 파라미터를 지운다. 메인 창과 다른
  릴리스로 도는 보조 창은(메인 heartbeat에 릴리스가 실림) 메인이 문서를 가진 뒤 메인의 릴리스로 다시 열린다.
  대상 릴리스마다 한 번만 시도한다.
- "booted"는 앱이 시작되자마자 보낸다. 임시 저장한 PDF 복원을 기다리지 않으므로, 큰 PDF 때문에 15초를 넘겨
  잘못 롤백되는 일이 없다.
- `sw.js`는 드물게 바뀐다. 바뀌면 새 worker는 아무것도 받지 않고 설치되어 대기하다가, 사용자가 새 릴리스로
  새로 고침할 때 활성화(`skipWaiting`)된다. 새 `sw.js`도 위 IndexedDB 스키마(`DB_VERSION` 1)를 읽을 수 있어야 한다.
