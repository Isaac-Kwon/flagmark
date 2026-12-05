# Flagmark — desktop app (Electron)

[English](#english) · [한국어](#한국어)

## English

The desktop app is a thin **shell** (this folder) around the **same web app** that runs as the PWA
(`apps/web`). The shell and the web layer have separate versions and separate update channels (spec §12.0):

| Line | Tag | What | Updated from |
|---|---|---|---|
| Web layer | `web-v1.5.0` | static web files + `release-manifest.json` (+ `.sig`) | the PWA host (`WEB_UPDATE_URL`, default `https://flagmark.isaack.dev/`) |
| Shell | `v1.2.0` | installers (with an embedded web layer) | GitHub Releases of this repository (electron-updater) |

### Architecture

```
src/main.ts          app lifecycle, windows, URL policy, IPC, boot watchdog
src/preload.ts       sandboxed preload: exposes window.pdfReviewerShell (contract: src/shellApi.ts)
src/protocol.ts      app:// scheme registration + handler      src/routing.ts   path normalization, routing (pure)
src/webStore.ts      web layer storage, selection, fallback, garbage collection
src/webUpdater.ts    E2: web layer update (manifest + signature, missing hashes only, progress)
src/manifestCheck.ts manifest validation, ed25519 verification (key list)
src/shellUpdater.ts  E1: shell update via electron-updater (GitHub provider, autoDownload=false)
src/keys.ts          trusted web-signing public keys
scripts/build.mjs    bundles main/preload (rolldown) + copies apps/web/dist into dist/web (embedded layer)
```

- **Permanent origin.** Windows load `app://flagmark/`. The scheme is registered privileged
  (standard, secure, fetch, CORS, stream) before `ready`; `protocol.handle` maps a request path to the served
  layer's `path → sha256 → file`. Navigation requests (the base, `?pane=…`, `?open=…`, extensionless paths) get
  `index.html`. `file://` is never used. **Never change the scheme or host**: IndexedDB (the notes)
  is keyed by the origin, and shell updates keep the notes only because it never changes. (It changed once, in
  shell 0.8.0, from `app://pdf-reviewer` to `app://flagmark`; notes stored under the old origin were not carried
  over. The base path is not part of the origin.)
- **No service worker** in Electron: the scheme has no `allowServiceWorkers`, and the web app skips registration
  when `window.pdfReviewerShell` exists (`apps/web/src/platform/electron.ts`). The update modal uses the
  Electron `UpdateProvider` (`apps/web/src/platform/electronUpdates.ts`) with two rows: web layer and shell.
- **Storage** (`<userData>/web/`): `blobs/<sha256>` (content-addressed), `versions/<version>+<build>.json`,
  `active.json` (active pointer + previous). The installer carries an **embedded web layer**
  (`resources/web`). Windows get the **newer** of the embedded layer and the active downloaded release (if it is
  complete, compatible and never failed). The notes of the desktop app are separate from the PWA's.
- **Fallback.** A window that loads a downloaded layer must report `booted` within 15 s (sent by
  `apps/web/src/pwa/updates.ts` after start-up). Otherwise, or when a downloaded file fails its SHA-256 check on
  first read, the release is marked failed, the embedded layer is served and the affected windows reload with a
  notice.
- **Debug log.** Off by default. When recording is on, the main process mirrors `console.*` and key events (start-up
  versions, renderer / child process crashes, failed loads, web layer fallbacks) into a ring buffer and
  `<userData>/logs/shell.log` (1 MB, then `shell.old.log`; `%APPDATA%\Flagmark\logs` on Windows,
  `~/Library/Application Support/Flagmark/logs` on macOS, `~/.config/Flagmark/logs` on Linux). Secrets are
  redacted. Recording is started, stopped and its level (debug, info, warn, error) chosen in **Help ▸ Debug information**;
  the setting is shared with the web page (`pdfReviewerShell.debug.setLogging()`, shellApi 4) and stored in
  `<userData>/logs/config.json`. The same dialog merges the shell log with the page log for export
  (`pdfReviewerShell.debug.shellLog()`).
- **PDFs from the OS** (file association, second launch, macOS `open-file`): each PDF opens in a new window
  (its own session); the page picks it up with `takeLaunchFiles()`.

### Security model

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, no `<webview>`; the renderer only sees the
  small `window.pdfReviewerShell` API, and every IPC handler checks that the sender is an `app://flagmark` page.
- The CSP of the web build (`apps/web/build/csp.ts`, one definition) is also sent as a response header.
- `window.open` of same-origin app URLs (detached panes, new-PDF windows) creates app windows with the same
  preload/session (the opener is kept, so the §5 handshakes work). Every other URL — including links inside
  PDFs and attempted navigations — opens in the default browser (`http`, `https`, `mailto` only).
- Permissions are denied except clipboard write, fullscreen and persistent storage.
- Paths are normalized strictly: encoded separators, `.`/`..` segments, backslashes, drive letters and control
  characters are refused; only files listed in a manifest are served (blob names are SHA-256 hex).

### Update channels

**Web layer (E2).** The main process fetches `release-manifest.json` and `release-manifest.json.sig` from
`WEB_UPDATE_URL`, verifies the ed25519 signature with the public keys in `src/keys.ts`, refuses lower versions
(downgrade) and releases whose `minShell` is higher than `SHELL_API` (the modal then advises a shell update),
downloads only hashes it does not have (files already in the embedded layer are copied locally), verifies each
SHA-256 and reports progress over IPC. [Reload] switches the active pointer and reloads this session's windows.
**Fail closed:** with no public key, an unsigned manifest or a bad signature nothing is installed and the modal
says why. `WEB_UPDATE_URL` is a build setting (`WEB_UPDATE_URL=… node scripts/build.mjs`, or the repository
variable of the same name in the release workflow).

**Shell (E1).** electron-updater, GitHub provider for `Isaac-Kwon/flagmark`, `autoDownload = false`:
[Update] → progress → [Restart]. Unsigned macOS builds and Linux deb/rpm cannot update themselves; the modal shows
[Open download page]. GitHub Releases in this repository are created **only** for shell tags `v<semver>`.

> **Required dependency:** `electron-updater` is loaded lazily and bundled into `dist/main.js` when installed.
> Install it once with `npm install -D electron-updater@6 -w apps/electron` (commit the lockfile); without it the
> shell builds and runs but reports shell updates as unavailable.

### Signing secrets

| Secret | Used for |
|---|---|
| `WEB_SIGNING_KEY` | ed25519 private key (base64 PKCS#8) signing `release-manifest.json` (Pages workflow and the shell build) |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER` | Windows code signing (Azure Trusted Signing). Since 2023 a certificate file in a secret is not possible. SignPath is an alternative for open source. |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | macOS Developer ID certificate (base64 .p12) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarization |

> **Warning:** without these secrets the installers are **unsigned**. Windows SmartScreen warns before running the
> installer; macOS Gatekeeper requires right-click > Open, and an unsigned mac app **cannot auto-update** (the
> app offers the download page instead). The release notes repeat this warning automatically.

### Web-signing key and rotation

Create a key: `node apps/electron/scripts/gen-web-signing-key.mjs` prints a private key (store it as the
`WEB_SIGNING_KEY` secret; never commit it) and a public key line for `src/keys.ts`. Until a key is listed there,
desktop web-layer updates stay disabled (the app keeps its embedded layer and updates through shell releases).

Rotation (both keys are accepted during a transition):
1. Generate a new key pair. Add the **new public key** to `WEB_SIGNING_KEYS` next to the old one.
2. Release a shell (`v*`) with both keys and wait until most installations have it.
3. Replace the `WEB_SIGNING_KEY` secret with the **new private key**; web releases are now signed with it
   (shells with both keys accept them; older shells keep their embedded layer until they update the shell).
4. In a later shell release remove the old public key. If a key leaks, skip the waiting: remove it in an urgent
   shell release.

### Building locally

```sh
npm run build                       # web app (BASE_PATH=/) -> apps/web/dist
npm run build:electron              # -> apps/electron/dist (main.js, preload.js, web/)
npx electron apps/electron          # run unpackaged (userData of the unpackaged app)
npm run e2e:electron                # Playwright Electron tests (e2e-electron/)
cd apps/electron && npm run pack    # unpacked app for this OS in apps/electron/release/
cd apps/electron && npm run dist    # installers for this OS (no publishing)
```

Unpackaged runs accept test settings: `PDF_REVIEWER_USER_DATA` (profile directory),
`PDF_REVIEWER_WEB_UPDATE_URL`, `PDF_REVIEWER_TEST_PUBKEYS`, `PDF_REVIEWER_BOOT_TIMEOUT_MS`, `PDF_REVIEWER_E2E`.
A packaged app ignores all of them (except `PDF_REVIEWER_WEB_UPDATE_URL`, which still requires a valid signature).

---

## 한국어

데스크톱 앱은 PWA(`apps/web`)와 **같은 웹 앱**을 감싸는 얇은 **셸**(이 폴더)입니다. 셸과 웹 층은 버전과
업데이트 경로가 따로입니다(지시서 §12.0).

| 계열 | 태그 | 내용 | 업데이트 출처 |
|---|---|---|---|
| 웹 층 | `web-v1.5.0` | 웹 정적 파일 + `release-manifest.json`(+ `.sig`) | PWA 배포 호스트(`WEB_UPDATE_URL`, 기본 `https://flagmark.isaack.dev/`) |
| 셸 | `v1.2.0` | 설치본(내장 웹 층 포함) | 이 저장소의 GitHub Releases(electron-updater) |

### 구조

- **영구 origin.** 창은 `app://flagmark/`를 엽니다. 스킴은 `ready` 전에 privileged(standard,
  secure, fetch, CORS, stream)로 등록하고, `protocol.handle`이 요청 경로를 활성 웹 층의 `path → sha256 → 파일`로
  매핑합니다. 내비게이션 요청(기본 경로, `?pane=…`, `?open=…`, 확장자 없는 경로)은 `index.html`을 받습니다.
  `file://`은 쓰지 않습니다. **스킴과 호스트를 절대 바꾸지 마세요.** 메모(IndexedDB)가 origin에
  묶여 있어서, origin이 바뀌지 않기 때문에 셸을 업데이트해도 메모가 유지됩니다. (셸 0.8.0에서 한 번
  `app://pdf-reviewer`에서 `app://flagmark`로 바꿨고, 이전 origin의 메모는 옮기지 않았습니다. 기본 경로는
  origin에 포함되지 않습니다.)
- **service worker 없음**: 스킴에 `allowServiceWorkers`를 주지 않고, 웹 앱은 `window.pdfReviewerShell`이 있으면
  등록을 건너뜁니다(`apps/web/src/platform/electron.ts`). 업데이트 모달은 Electron용 `UpdateProvider`
  (`apps/web/src/platform/electronUpdates.ts`)로 웹 층과 셸을 두 줄로 보여 줍니다.
- **저장**(`<userData>/web/`): `blobs/<sha256>`(내용 주소), `versions/<version>+<build>.json`, `active.json`
  (활성 포인터 + 직전 버전). 설치본에는 **내장 웹 층**(`resources/web`)이 있고, 창은 내장 층과 활성 포인터의
  내려받은 버전(완전하고, 셸 API와 맞고, 실패한 적 없는 것) 중 **더 새로운 것**을 받습니다. 데스크톱 앱의
  메모는 PWA와 별도 저장소입니다.
- **폴백.** 내려받은 층을 연 창은 15초 안에 `booted`를 보내야 합니다(`apps/web/src/pwa/updates.ts`가 시작 후
  전송). 보내지 않거나, 내려받은 파일이 처음 읽을 때 SHA-256 검사에 실패하면 그 버전을 실패로 표시하고 내장
  층으로 돌아가 해당 창을 안내와 함께 새로고침합니다.
- **OS에서 연 PDF**(파일 연결, 두 번째 실행, macOS `open-file`): PDF마다 새 창(독립 세션)으로 열고, 페이지가
  `takeLaunchFiles()`로 받아 갑니다.

### 보안 모델

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `<webview>` 금지. 렌더러는 작은
  `window.pdfReviewerShell` API만 보며, 모든 IPC 처리기는 보낸 쪽이 `app://flagmark` 페이지인지 확인합니다.
- 웹 빌드의 CSP(`apps/web/build/csp.ts` 한 곳에서 정의)를 응답 헤더로도 보냅니다.
- 같은 origin 앱 URL의 `window.open`(분리 pane, 새 PDF 창)은 같은 preload/세션의 앱 창이 됩니다(opener 유지,
  §5 핸드셰이크 그대로 동작). 그 밖의 URL(PDF 안 링크, 페이지 이동 시도 포함)은 기본 브라우저로 엽니다
  (`http`, `https`, `mailto`만).
- 권한은 클립보드 쓰기, 전체 화면, 영구 저장소 외에는 거부합니다.
- 경로는 엄격하게 정규화합니다. 인코딩된 구분자, `.`/`..`, 역슬래시, 드라이브 문자, 제어 문자를 거부하고,
  매니페스트에 있는 파일만 제공합니다(blob 이름은 SHA-256 16진수).

### 업데이트 경로

**웹 층(E2).** main 프로세스가 `WEB_UPDATE_URL`에서 `release-manifest.json`과 `.sig`를 받아 `src/keys.ts`의
공개키로 ed25519 서명을 검증하고, 낮은 버전(다운그레이드)과 `minShell`이 `SHELL_API`보다 높은 버전(모달이 셸
업데이트를 안내)을 거부합니다. 없는 해시만 받고(내장 층에 이미 있는 파일은 로컬 복사), 파일마다 SHA-256을
대조하며 진행률을 IPC로 보냅니다. [새로고침]은 활성 포인터를 바꾸고 같은 세션의 창을 새로고침합니다.
**실패 시 닫힘(fail closed):** 공개키가 없거나, 매니페스트에 서명이 없거나, 서명이 틀리면 아무것도 설치하지
않고 모달에 이유를 표시합니다. `WEB_UPDATE_URL`은 빌드 설정입니다(`WEB_UPDATE_URL=… node scripts/build.mjs`,
또는 릴리스 워크플로의 같은 이름 저장소 변수).

**셸(E1).** electron-updater, `Isaac-Kwon/flagmark`의 GitHub provider, `autoDownload = false`:
[업데이트] → 진행 바 → [다시 시작]. 서명 없는 macOS와 Linux deb/rpm은 스스로 업데이트할 수 없어 [다운로드
페이지 열기]를 보여 줍니다. 이 저장소의 GitHub Release는 셸 태그 `v<semver>`에서**만** 만듭니다.

> **필요한 의존성:** `electron-updater`는 지연 로드되며, 설치되어 있으면 `dist/main.js`에 번들됩니다.
> `npm install -D electron-updater@6 -w apps/electron`으로 한 번 설치하고 lockfile을 커밋하세요. 없으면 셸은
> 빌드·실행되지만 셸 업데이트를 "사용할 수 없음"으로 처리합니다.

### 서명 시크릿

| 시크릿 | 용도 |
|---|---|
| `WEB_SIGNING_KEY` | `release-manifest.json`을 서명하는 ed25519 개인키(base64 PKCS#8). Pages 워크플로와 셸 빌드 |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`, `AZURE_SIGNING_PUBLISHER` | Windows 코드 서명(Azure Trusted Signing). 2023년부터 "시크릿에 인증서 파일" 방식은 불가. 오픈소스는 SignPath도 가능 |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | macOS Developer ID 인증서(base64 .p12) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS 공증 |

> **경고:** 이 시크릿이 없으면 설치본은 **서명 없이** 만들어집니다. Windows는 SmartScreen 경고가 뜨고, macOS는
> 우클릭 > 열기가 필요하며 서명 없는 mac 앱은 **자동 업데이트가 안 됩니다**(앱이 다운로드 페이지를 안내).
> 릴리스 노트에도 이 경고가 자동으로 들어갑니다.

### 웹 서명 키와 교체

키 만들기: `node apps/electron/scripts/gen-web-signing-key.mjs`가 개인키(시크릿 `WEB_SIGNING_KEY`로 저장, 절대
커밋 금지)와 `src/keys.ts`에 넣을 공개키 줄을 출력합니다. 공개키를 넣기 전까지 데스크톱의 웹 층 업데이트는
꺼져 있습니다(내장 웹 층을 쓰고 셸 릴리스로 업데이트).

교체 절차(전환 기간에는 두 키 모두 허용):
1. 새 키 쌍을 만들고 **새 공개키**를 기존 키와 함께 `WEB_SIGNING_KEYS`에 넣습니다.
2. 두 키가 든 셸(`v*`)을 릴리스하고 대부분의 설치본이 업데이트될 때까지 기다립니다.
3. 시크릿 `WEB_SIGNING_KEY`를 **새 개인키**로 바꿉니다. 이후 웹 릴리스는 새 키로 서명됩니다(두 키를 가진 셸은
   받아들이고, 이전 셸은 셸을 업데이트할 때까지 내장 층을 유지).
4. 다음 셸 릴리스에서 옛 공개키를 뺍니다. 키가 유출됐으면 기다리지 말고 긴급 셸 릴리스로 바로 뺍니다.

### 로컬 빌드

```sh
npm run build                       # 웹 앱(BASE_PATH=/) -> apps/web/dist
npm run build:electron              # -> apps/electron/dist (main.js, preload.js, web/)
npx electron apps/electron          # 패키징 없이 실행
npm run e2e:electron                # Playwright Electron 테스트(e2e-electron/)
cd apps/electron && npm run pack    # 이 OS용 압축 해제 앱 -> apps/electron/release/
cd apps/electron && npm run dist    # 이 OS용 설치본(게시 안 함)
```

패키징하지 않은 실행에서만 테스트 설정을 받습니다: `PDF_REVIEWER_USER_DATA`(프로필 폴더),
`PDF_REVIEWER_WEB_UPDATE_URL`, `PDF_REVIEWER_TEST_PUBKEYS`, `PDF_REVIEWER_BOOT_TIMEOUT_MS`, `PDF_REVIEWER_E2E`.
설치본은 이 값들을 무시합니다(`PDF_REVIEWER_WEB_UPDATE_URL`만 예외이며, 이때도 올바른 서명이 필요합니다).
