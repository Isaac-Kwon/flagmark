# User manual and in-app tutorial: design / 사용자 매뉴얼과 앱 안 체험판: 설계

[English](#english) · [한국어 요약](#한국어-요약)

Status: **design only, nothing implemented** (2026-12-02, web 0.25.1). Open questions for the owner are in §6.

## English

### 0. Goal

Users can learn the app in two ways that share one source of truth:

- **A. Manual subpage**: static pages at `/pdf-reviewer/manual/`. You can read them, search them with the
  browser, link to them and print them. They are the reference: every feature, setting and shortcut.
- **B. In-app tutorial (trial)**: a guided tour inside the real app on a bundled sample PDF. The user really
  quotes, writes a note and copies the review, but nothing is saved to their data. It teaches the core loop.
  Each step links to the matching manual topic.

The existing Quick start (`onboarding/Guide.tsx`, 3 steps) stays as the shortest form. It gains a
"Try the tutorial" button.

Non-goals (v1): video, full-text search inside the manual, a hosted docs service, any server.

### 1. Shared content model

- **Topic IDs** are the link between A and B. Example: `quote`, `area-select`, `notes-blocks`, `overall-comment`,
  `export-copy`, `export-save`, `import-review`, `relink-version`, `full-view`, `detach-panes`, `storage-modes`,
  `recent-docs`, `ai-setup`, `ai-jobs`, `shortcuts`, `settings-backup`, `debug-info`, `install-pwa`, `install-ios`.
- `apps/web/src/manual/topics.ts` holds the registry `{ id, path: "<page>.html#<anchor>" }`. The app gets manual
  URLs only through `manualUrl(topicId, lang)`.
- A unit test builds the manual and checks that every registered topic resolves to an existing page and anchor.
  It also checks that every tutorial step's `topic` is registered. This means no dead "Learn more" links.
- Feature inventory for the first draft: menu commands (`menu/registry.ts`, `menu/appCommands.ts`), settings
  (`settings/schema.ts`), shortcuts (`notes/keyboardShortcuts.tsx`). A small script can list them so that new
  commands without a manual topic stand out. Make it a warning, not a CI failure.

### 2. A. Manual subpage

#### 2.1 Source and build

- Source: Markdown in `apps/web/manual/<lang>/*.md`, one file per page (≈10 pages: Getting started, Reading &
  quoting, Writing notes, Output format, Import & other versions, Windows & layout, Storage & privacy, AI features,
  Settings, Keyboard shortcuts, Troubleshooting). Front matter gives the title, order and topic anchors.
- Build: `scripts/build-manual.mjs` renders it to static HTML in `apps/web/dist/manual/<lang>/`. It runs as part of
  `npm run build` after Vite. The Markdown renderer must not add a dependency that changes the lockfile without
  `npm install` (see CLAUDE.md).
  Check first whether the notes Markdown code can be reused.
- Output is **plain HTML + one CSS file, no JS**. This keeps it CSP-friendly with no inline scripts. The CSS
  reuses `app/tokens.css` so light, dark and high contrast follow the system and match the app (DESIGN.md). It
  uses Pretendard from the app's own assets and has no external fonts.
- Page layout: left table of contents, content, "On this page" anchors on wide screens. Each page header says
  "For PDF Reviewer web x.y". Footer has a language switch and a link back to the app.
- Languages: **en + ko** first (same rule as the other docs). For other UI languages the app links to the en
  manual. The tutorial strings are fully translated (§3.6), so those users still get a localized walkthrough.

#### 2.2 Screenshots

- `scripts/manual-shots.mjs` uses Playwright on `vite preview`. It opens **fixtures/ PDFs only** and stages states
  (quote inserted, notes filled, dialogs open). It captures light-theme PNG/WebP per language at fixed viewport
  and scale.
- The images are committed in `apps/web/manual/img/<lang>/` and regenerated on demand, not on every build. This
  keeps builds fast and deterministic.
- **Privacy:** screenshots must never come from `samples/`. The script refuses any path outside `fixtures/` and
  `apps/web/public/tutorial/`.

#### 2.3 Hosting and the service worker (blocking issue)

- `public/sw.js` answers **every navigation** inside `/pdf-reviewer/` with the active release's `index.html`
  (`isDocumentPath` + `serveNavigation`). As it is today, `/pdf-reviewer/manual/…` would open the app, not the
  manual.
- Fix: in the fetch handler, return early for `rel.startsWith("manual/")` (network, browser HTTP cache). The manual
  is **not** part of the release manifest or precache. That avoids growing the "app size", and the hash-stability
  rules (§12.3) are not touched.
  - Offline: the browser shows its own offline page. That is acceptable for v1. Later option: put manual files in
    the release manifest as a separate, lazily cached group.
- `scripts/pages-retain.mjs` keeps files of the latest two releases. The manual is rebuilt on every deploy, so
  only the current manual is live. Old releases link to the current manual, which is fine.
- Deploy timing: Pages deploys on web tags, so manual edits go live with the next web release. A manual-only
  change is docs and does not bump the version. Note it in the next release's notes if it matters to users.
- **Electron**: the web layer is served from `app://pdf-reviewer/pdf-reviewer/`. The manual opens in the system
  browser at the public URL (`shell.openExternal`, through the existing external-link path). Do not bundle it
  into the shell for v1.
  - The base URL is a build constant. Forks and self-hosting get a manual URL relative to `BASE_PATH`.

#### 2.4 Entry points in the app

- Help ▸ **User manual** (new command `help.manual`, group `help`, order 10). Opens `manualUrl("index", uiLang)`
  in a new tab, or in the system browser on desktop.
- Context "?" links (small icon button, accessible name "Help: <topic>"). Add them only where a setting or dialog
  needs explanation: Settings sections (storage mode, AI provider, backup), the Import dialog, Link to another
  version, Debug information. Do not add them to the main toolbars.
- Quick start dialog: "Read the manual" link next to Close.
- **LaTeX add-on**: per the owner's decision, the add-on is surfaced only in Help ▸ LaTeX add-on and desktop
  File ▸ Send to LaTeX sources. The manual therefore has **no LaTeX page in its table of contents** until the
  owner says the add-on is ready. A page linked only from the LaTeX add-on dialog is allowed (§6, Q3).

### 3. B. In-app tutorial (trial)

#### 3.1 Entry points

- Open screen: a secondary button **Try with a sample PDF** under "Open a PDF". The Quick start card gets
  **Start tutorial**.
- Help ▸ **Interactive tutorial** (`help.tutorial`).
- URL `?tutorial=1` (or `#tutorial`) starts it on load, so the manual's "Try it in the app" button can link
  straight in.
- If a document is already open: on desktop the tutorial opens in a **new window** (`session/newWindow.ts`).
  Windows are independent sessions (§5), so the user's document stays untouched. On mobile, the current document
  is closed first; its notes are already saved, as with any close.

#### 3.2 Sample PDF

- A purpose-made PDF, not a test fixture: `apps/web/tutorial/src/tutorial-{en,ko}.tex` →
  `apps/web/public/tutorial/tutorial-{en,ko}.pdf`. It is built reproducibly the same way as fixtures
  (`SOURCE_DATE_EPOCH=0`) and committed. It stays small (< 150 KB, 3–4 pages).
- The PDF itself carries the exercises: a highlighted sentence that says "Select this sentence and press Q", a
  figure for area selection, a second page for page linking, a two-column passage. Other UI languages use the en
  PDF; the tour text around it is translated.
- It is part of `dist/`, so it lands in the release manifest and works offline and in Electron like any other app
  file. Its hash changes only when the PDF is rebuilt.

#### 3.3 Isolation (no trace in the user's data)

- A **tutorial session flag** (`tutorialMode` signal in `app/state.ts`) swaps the storage singletons for the
  session:
  - `notesStore` → `MemoryNotesStore` (new, implements `NotesStore`; lives only in memory).
  - PDF copies (`pdfCopies`) and file handles (`attachLocator`): no-ops.
  - Recent list: the tutorial document is never recorded.
  - `pending.ts` localStorage snapshots: skipped.
- Settings changed during the tour are real settings (the user may want to keep the theme they picked). The tour
  itself never changes settings.
- Copy / Save work for real, so the user sees and can keep the actual review output.
- A permanent banner reads: "Tutorial: notes here are not saved. [Exit tutorial]". Exit closes the document and
  returns to the open screen. If the user has written notes, they are asked first ("Copy the review before
  leaving?").
- Disabled in tutorial mode for v1: Detach panes and Import review (both need a real session and storage). Their
  steps are explanation-only cards.
- Test: after a full tutorial run, the `pdf-reviewer` IndexedDB has no document record, and the Recent list and
  OPFS are unchanged.

#### 3.4 Tour engine

- `apps/web/src/tutorial/`: `steps.ts` (data), `Tour.tsx` (overlay), `engine.ts` (state machine), `tutorial.css`.
- A step is declarative data:
  ```ts
  interface TourStep {
    id: string;
    target?: string;            // data-testid of the element to point at; none → centered card
    title: () => string;        // t("tutorial.<id>.title", …)
    body: () => string;
    advance: { command: string } | { event: TourEvent } | "next"; // what moves to the next step
    topic?: ManualTopicId;      // "Learn more" link into the manual
    platforms?: ("desktop" | "mobile")[];
  }
  ```
- Steps advance on what the user does, not only on a Next button. Commands are already central
  (`menu/registry.ts`), so the engine subscribes to a new `onCommandRun(id)` hook there. Example: `pdf.quote`,
  `notes.copyOutput`. A few non-command actions emit `TourEvent`s from one place each: a note was typed, the page
  changed, an area was selected.
- The overlay is **non-modal**. A popover is anchored to the target with a highlight ring, and the rest of the app
  stays usable. It repositions on resize and pane resize. It never covers its own target.
- Accessibility: the popover has `role="dialog"` with `aria-live="polite"` for step changes. Focus does not move
  away from where the user is working. Esc skips the step, Shift+Esc exits. Every step offers Back / Next / Exit.
  Text and controls follow the font scale and high contrast.
- A missing target (layout differs, pane detached, mobile tab hidden) falls back to a centered card. The tour
  never gets stuck.
- Progress is kept in `localStorage["pdf-reviewer:tutorial"]` (`{ lastStep, completed }`), following the prefix
  rule in spec §12.2. "Resume tutorial" is offered once.

#### 3.5 Steps (v1)

Core path, about 5 minutes:

1. Welcome: the two panes (PDF left, notes right) and what the review is for.
2. Select the marked sentence → **Quote** (Q). Advances on the `pdf.quote` command.
3. Write a note under the quote. Advances on a typed note.
4. **Area selection** on the figure (its shortcut, Esc cancels).
5. Go to page 2 and watch the notes follow the page.
6. **Overall comment** pane.
7. Review tags (Mod+1–9) and the formatting toolbar. Short.
8. **Copy** the review and see the output format (§4.1). Advances on `notes.copyOutput`. Optionally Save `.md`.
9. Shortcuts: press **?**.
10. Done. Links: "Open your own PDF", "Read the manual", and where your notes are stored (storage modes).

Optional chapters, offered at the end (explanation cards, no isolation risk): Full view, Import a review / link to
another version, Detach panes (desktop), AI features (only if the user has configured AI; never prompts for a
key, matching the "no default AI" rule), Settings backup. Mobile gets its own core path: tabs instead of panes,
long-press selection, no keyboard steps.

#### 3.6 i18n

All tour strings go through `t("tutorial.…", englishFallback)`. Run `node scripts/i18n-extract.mjs` and translate
into all 9 UI languages (`npm run i18n:check`). The review output stays untranslated (unchanged rule).

### 4. Testing

- Unit: topic registry ↔ built manual (no dead anchors); every step has strings in all languages; the engine's
  state machine (advance, back, missing target fallback).
- E2E (Playwright, desktop + mobile viewport): run the full core path on the sample PDF, check the copied output
  matches a snapshot, check the IndexedDB / Recent list / OPFS are untouched, check that `/pdf-reviewer/manual/`
  is served as the manual and not the app after the SW is active. Before running: `npm run build`, and test on
  :4174 because :4173 may be another session's preview.
- Manual build in CI: fails on broken internal links or missing images.

### 5. Phases (each phase is its own commit with a web version bump)

| Phase | Content | Bump |
|---|---|---|
| P0 | Feature inventory script, topic list, page outline (en). Docs only | none |
| P1 | Manual build + SW exception + Help ▸ User manual, en + ko text, no screenshots yet | web minor |
| P2 | Tutorial engine, isolation, sample PDF, core path (desktop) | web minor |
| P3 | Mobile path, optional chapters, context "?" links | web minor |
| P4 | Screenshot automation, "Try it in the app" links from the manual | web patch |

### 6. Open questions for the owner

1. Manual languages: en + ko only (proposal), or all 9 UI languages?
2. Path: `/pdf-reviewer/manual/` (proposal) or a separate repo or site?
3. LaTeX add-on in the manual: hidden from the TOC until ready (proposal), or a page now?
4. Tutorial on iPhone/iPad in a browser tab: the install gate blocks opening PDFs there. Allow the bundled sample
   anyway (no storage needed in tutorial mode), or keep the gate?
5. Should the user be able to keep the tutorial notes as a real review (convert at exit), or always discard them
   (proposal: discard; Copy/Save is the way to keep them)?
6. Offline manual later (precache group), or online-only for good?

---

## 한국어 요약

상태: **설계만 있음, 구현 없음** (2026-12-02, web 0.25.1).

**두 가지 형태, 하나의 내용 체계.** 토픽 ID(`quote`, `export-copy`, `storage-modes` …)가 둘을 잇는다.
`apps/web/src/manual/topics.ts`에 등록하고, 앱은 `manualUrl(topicId, lang)`으로만 매뉴얼 주소를 만든다.
깨진 링크는 단위 테스트가 잡는다.

**A. 매뉴얼 하위 페이지** (`/pdf-reviewer/manual/<lang>/`)
- 원본은 `apps/web/manual/<lang>/*.md`. `scripts/build-manual.mjs`가 빌드 때 JS 없는 정적 HTML과 CSS 하나로
  만든다. CSS는 `tokens.css`를 재사용해 테마가 앱과 같다. 외부 폰트나 CDN은 쓰지 않는다.
- 언어는 우선 en과 ko. 다른 UI 언어에서는 en 매뉴얼로 연결한다.
- 스크린샷은 Playwright 스크립트로 만든다. **fixtures/와 튜토리얼 PDF만** 쓰고 `samples/`는 거부한다.
  이미지는 커밋하고 필요할 때 다시 만든다.
- **막히는 문제**: 지금 `sw.js`는 `/pdf-reviewer/` 안의 모든 페이지 이동에 앱의 `index.html`을 돌려준다.
  `manual/` 경로는 SW가 건너뛰게 한다. 매뉴얼은 release manifest와 precache에서 빠지므로 오프라인에서는
  열리지 않는다(v1에서는 허용).
- Electron에서는 공개 URL을 시스템 브라우저로 연다. 배포는 web 태그 때만 되므로 매뉴얼 수정은 다음 웹
  릴리스 때 반영된다. 매뉴얼만 바꾼 커밋은 문서 변경이라 버전을 올리지 않는다.
- 진입점: 도움말 ▸ 사용자 매뉴얼, 설정과 대화상자에 필요한 곳에만 "?" 링크, Quick start에 링크.
  LaTeX 애드온은 기존 결정대로 목차에 넣지 않는다.

**B. 앱 안 체험판(튜토리얼)**
- 진입점: 첫 화면의 "샘플 PDF로 체험", Quick start 카드의 "튜토리얼 시작", 도움말 ▸ 대화형 튜토리얼,
  `?tutorial=1` 주소. 데스크톱에서 문서가 이미 열려 있으면 새 창에서 시작한다.
- 샘플 PDF는 `apps/web/tutorial/src/tutorial-{en,ko}.tex`로 재현 가능하게 빌드해 `public/tutorial/`에 커밋한다.
  PDF 본문에 "이 문장을 선택하고 Q" 같은 연습 지시가 들어 있다. dist에 포함되므로 오프라인과 Electron에서도
  동작한다.
- **격리**: 튜토리얼 모드에서는 메모 저장소를 메모리 저장소로 바꾼다. PDF 사본, 파일 핸들, 최근 문서 목록,
  pending 스냅샷은 모두 쓰지 않는다. Copy와 Save는 실제로 동작한다. "메모가 저장되지 않음" 배너와
  튜토리얼 종료 버튼을 계속 보여 준다. 창 분리와 가져오기는 v1에서 설명 카드로만 보여 준다.
- **투어 엔진**: 단계는 선언형 데이터다. 사용자가 실제로 한 행동(명령 레지스트리의 `onCommandRun` 훅과
  몇 개의 이벤트)으로 다음 단계로 넘어간다. 오버레이는 모달이 아니며 대상 요소 옆에 말풍선을 띄운다.
  대상이 없으면 가운데 카드로 대체하므로 멈추지 않는다. 진행 상태는 `localStorage["pdf-reviewer:tutorial"]`에
  저장한다.
- 핵심 경로는 약 5분이다: 화면 소개 → 인용(Q) → 메모 → 영역 선택 → 페이지 연동 → 전체 코멘트 → 태그와 서식
  → Copy로 출력 형식 확인 → ? 단축키 → 마무리. 선택 장(Full view, 가져오기, 창 분리, AI(설정한 경우만),
  설정 백업)과 모바일 전용 경로는 따로 둔다.
- 투어 문구는 모두 `t()`로 9개 언어에 번역한다.

**단계**: P0 기능 목록과 목차(문서만) → P1 매뉴얼 빌드, SW 예외, 도움말 메뉴(web minor) → P2 튜토리얼 엔진,
격리, 샘플 PDF(web minor) → P3 모바일, 선택 장, "?" 링크(web minor) → P4 스크린샷 자동화(web patch).

**결정이 필요한 것** (§6): 매뉴얼 언어 범위, 경로, LaTeX 페이지 여부, iOS 브라우저 탭에서의 튜토리얼 허용,
튜토리얼 메모를 실제 리뷰로 남길지, 매뉴얼 오프라인 지원.
