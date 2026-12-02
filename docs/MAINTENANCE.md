# Maintenance notes: refactoring candidates / 유지보수 메모: 리팩토링 후보

[English](#english) · [한국어](#한국어)

## English

The app was built quickly with little up-front planning. It works, but some areas will likely need
refactoring for long-term maintenance. Nothing here is urgent. When you work in one of these areas
anyway, check whether the cleanup fits into that change.

Measured on 2026-12-02 (web 0.23.1). Numbers will drift, so re-measure before acting on them.
Tools that would help with this (dependency-cruiser, knip, jscpd and others) are listed in docs/TODO.md.

### Size snapshot

- About 61k code lines (blank and comment lines excluded): ~43k source, ~18k tests.
- Copy-paste duplication is low. In source code, 2.5% of significant lines sit in repeated blocks
  (6+ matching lines); in tests, 4.0%. Most of the source figure is theme CSS.
- So the bigger wins are in design-level duplication (the same job built twice in different words) and
  in scope (large features), not in literal copies.

### 1. Similar implementations to consider merging

These pairs share code blocks. They probably share more structure than the clone check can see, so
read both sides before deciding.

| Pair | Likely shared part |
|---|---|
| `apps/web/src/notes/NotesPane.tsx` ↔ `apps/web/src/notes/OverallPane.tsx` | Notes pane shell and editor wiring |
| `apps/web/src/editor-cm/CodeMirrorEditor.ts` ↔ `apps/web/src/notes/editor.ts` (and `FullViewEditor.ts`) | CodeMirror setup and extensions |
| `apps/web/src/ai/kinds/polish.ts` ↔ `apps/web/src/ai/kinds/translate.tsx` (and their `*View.tsx`) | AI job kind boilerplate |
| `apps/electron/src/webUpdater.ts` ↔ `apps/web/src/pwa/download.ts` | Update download and verification |
| `apps/web/public/sw.js` ↔ `apps/web/src/pwa/appdb.ts` / `manifest.ts` | Cache and IndexedDB handling |
| `apps/web/src/notes/emailView.tsx` ↔ `notes/exporting.tsx` ↔ `storage/saveText.ts` | Save and export helpers |
| `scripts/pages-retain.mjs` ↔ `scripts/pages-retain-latex.mjs` | Same script, two targets |

### 2. Theme CSS

`apps/web/src/app/tokens.css`, `styles/fancy.css` and `styles/minimal.css` repeat large variable
blocks per theme and mode. Defining a shared base once and overriding only the values that differ
would shrink them and make theme changes less error-prone.

### 3. Large modules to split or review

| File | Lines | Note |
|---|---|---|
| `apps/web/src/notes/emailView.tsx` | ~920 | With `packages/core/src/email.ts` and `emailFormat.ts`, the email feature is ~1.9k lines |
| `packages/merge/src/merge.ts` | ~920 | |
| `apps/web/src/session/index.ts` | ~850 | Also has repeated blocks within the file |
| `apps/web/src/debug/trace.ts` | ~820 | Debug log input trace |
| `apps/web/src/pdf/PdfPane.tsx` | ~740 | |
| `apps/web/src/menu/MenuBar.tsx` | ~690 | |

### 4. Scope review

Before adding to a big feature (email, debug trace, AI settings and job queue), ask whether all of it
still earns its weight. Removing or simplifying a feature cuts more code than deduplication does.

### Ground rules for refactoring

- Keep behavior identical and keep the existing tests passing. Add tests first where coverage is thin.
- One area per commit. A pure refactor changes nothing users get, so it needs no version bump.
  If a refactor changes behavior, it is a user-visible change and follows the versioning rule in `CLAUDE.md`.
- Shared modules must not pull web-only code into `packages/*` or Electron-only code into `apps/web`.

## 한국어

이 앱은 초기 계획을 많이 세우지 않고 빠르게 만들었습니다. 지금은 잘 동작하지만, 오래 유지보수하려면
나중에 리팩토링이 필요할 수 있는 부분이 있습니다. 급한 작업은 아닙니다. 아래 영역을 다른 이유로 손볼 때
정리도 같이 할 수 있는지 확인하세요.

2026-12-02(web 0.23.1) 기준 측정값이라, 작업 전에 다시 측정하세요.

- **규모:** 순수 코드 약 61,000줄(소스 약 43,000, 테스트 약 18,000).
- **복붙 중복은 적습니다.** 6줄 이상 같은 블록이 반복되는 비율은 소스 2.5%, 테스트 4.0%이고,
  소스 쪽은 대부분 테마 CSS입니다. 줄일 여지는 복붙보다 아래 항목에 있습니다.
- **비슷한 구현 합치기:** 메모 패널 두 종, CodeMirror 에디터 설정, AI 작업 종류(polish, translate),
  Electron 업데이트와 PWA 다운로드, 저장·내보내기 도우미, `pages-retain` 스크립트 두 개.
  위 표 1을 참고하고, 합치기 전에 양쪽 코드를 모두 읽어 보세요.
- **테마 CSS:** 테마와 모드마다 반복되는 변수 블록을 공통 기본값과, 기본값과 다른 값만 덮어쓰는 구조로 바꾸기.
- **큰 모듈 쪼개기:** 이메일 기능(약 1,900줄), `merge.ts`, `session/index.ts`, `debug/trace.ts`,
  `PdfPane.tsx`, `MenuBar.tsx`.
- **범위 검토:** 이메일, 디버그 추적, AI 설정과 작업 큐처럼 큰 기능을 늘리기 전에, 그만한 가치가 있는지
  먼저 따져 보세요. 기능을 줄이는 쪽이 중복 제거보다 코드를 더 많이 줄입니다.
- **원칙:** 동작은 그대로 두고 기존 테스트를 통과시킵니다. 커밋 하나에 영역 하나만 다룹니다.
  동작이 바뀌지 않는 리팩토링은 버전을 올리지 않고, 동작이 바뀌면 `CLAUDE.md`의 버전 규칙을 따릅니다.
