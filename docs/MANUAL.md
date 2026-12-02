# User manual and in-app tutorial: design / 사용자 매뉴얼과 앱 안 체험판: 설계

[English](#english) · [한국어 요약](#한국어-요약)

Status: **design only, nothing implemented** (web 0.25.1). Owner decisions of 2026-12-02 are in §6.

## English

### 0. Goal

Users can learn the app in two ways that share one source of truth:

- **A. Manual subpage**: static pages at `/pdf-reviewer/manual/<lang>/`, in every UI language, available
  offline. You can read them, search them with the browser, link to them and print them. They are the
  reference: every feature, setting and shortcut, plus the LaTeX add-on.
- **B. In-app tutorial (trial)**: a guided tour inside the real app on a bundled sample PDF. The user really
  quotes, writes a note and copies the review, but nothing is saved to their data. It teaches the core loop.
  Each step links to the matching manual topic.

The existing Quick start (`onboarding/Guide.tsx`, 3 steps) stays as the shortest form. It gains a
"Try the tutorial" button.

Non-goals (v1): video, full-text search inside the manual, a hosted docs service, any server.

### 1. Shared content model

- **Topic IDs** are the link between A and B. Examples: `quote`, `area-select`, `notes-blocks`, `overall-comment`,
  `export-copy`, `export-save`, `import-review`, `relink-version`, `full-view`, `detach-panes`, `storage-modes`,
  `recent-docs`, `ai-setup`, `ai-jobs`, `shortcuts`, `settings-backup`, `debug-info`, `install-pwa`, `install-ios`,
  `latex-sty`, `latex-comments-file`, `latex-merge`, `latex-synctex`, `latex-send`.
- `apps/web/src/manual/topics.ts` holds the registry `{ id, path: "<page>.html#<anchor>" }`. The app gets manual
  URLs only through `manualUrl(topicId, lang)`.
- A unit test builds the manual and checks that every registered topic resolves to an existing page and anchor
  **in every language**. It also checks that every tutorial step's `topic` is registered. This means no dead
  "Learn more" links.
- Feature inventory for the first draft: menu commands (`menu/registry.ts`, `menu/appCommands.ts`), settings
  (`settings/schema.ts`), shortcuts (`notes/keyboardShortcuts.tsx`). A small script lists them so that new
  commands without a manual topic stand out. Make it a warning, not a CI failure.

### 2. A. Manual subpage

#### 2.1 Source, build and languages

- Source: Markdown in `apps/web/manual/<lang>/*.md`, one file per page. Pages: Getting started, Reading &
  quoting, Writing notes, Output format, Import & other versions, Windows & layout, Storage & privacy, AI features,
  Settings, Keyboard shortcuts, **LaTeX add-on**, Troubleshooting. Front matter gives the title, order and topic
  anchors.
- **All UI languages** (en, ko, ja, zh, de, fr, it, es, pt). en is the source. Each translated page records the
  hash of the en page it was translated from (front matter `source:`). `npm run manual:check` reports:
  - errors: a missing page, or anchors and topic IDs that differ from en;
  - warnings: stale translations, where the en page changed after the translation.
  Order: en first, then ko (the owner reviews it), then the other seven.
- Build: a Vite plugin (`build/manual-plugin.ts`) renders the pages into `dist/manual/<lang>/` during
  `npm run build`. It runs **before** the release-manifest plugin (`closeBundle`, `order: "post"`), so the
  manual lands in `release-manifest.json` like any other app file (§2.3). Check first whether the notes Markdown
  code can be reused. A new renderer dependency needs `npm install` so `npm ci` stays valid (CLAUDE.md).
- Output is **plain HTML + one CSS file, no JS**. This keeps it CSP-friendly with no inline scripts. The CSS
  reuses `app/tokens.css` so light, dark and high contrast follow the system and match the app (DESIGN.md). It
  uses Pretendard from the app's own assets and has no external fonts.
- Page layout: left table of contents, content, "On this page" anchors on wide screens. Each page header says
  "For PDF Reviewer web x.y". Footer has a language switch and a link back to the app.

#### 2.2 Screenshots

- `scripts/manual-shots.mjs` uses Playwright on `vite preview`, with the UI language set to each manual
  language. It opens **fixtures/ PDFs only** and stages states (quote inserted, notes filled, dialogs open).
  It captures light-theme WebP at fixed viewport and scale.
- The images are committed in `apps/web/manual/img/<lang>/` and regenerated on demand, not on every build. This
  keeps builds fast and deterministic.
- Keep them few: only where a picture saves a paragraph, about 8–10 per language. Budget: **≤ 1.5 MB per language**
  (HTML + images). The build fails above it.
- **Privacy:** screenshots must never come from `samples/`. The script refuses any path outside `fixtures/` and
  `apps/web/public/tutorial/`.

#### 2.3 Offline: the manual is part of the release

The manual ships inside the web layer, so it works offline in the PWA and in Electron. It always matches the
exact version the user runs.

- **Release manifest.** Manual files are ordinary release files: content-addressed blobs, signed manifest, the
  same update flow (§12.3). Unchanged pages keep their hash, so an update does not download them again. App chunks
  are untouched, so the hash-stability check is unaffected.
- **Download size: language groups.** Precaching nine languages would make every install about 9× bigger than
  needed. Manifest entries under `manual/` get an optional `group: "manual:<lang>"`.
  - The service worker precaches the core files plus the manual of the current UI language and en.
  - It fetches another language's group in the background when the UI language changes or when such a page is
    first opened. After that, the group is kept and updated with the release like any other blob.
  - Electron's web-layer updater downloads all groups. Desktop disk is cheap, and that avoids a second code path
    there.
  - The app-size figure (§12.2, `recent/appSize.ts`) counts only the downloaded files.
- **Service worker (`public/sw.js`), required change.** Today every navigation inside the scope gets the app's
  `index.html` (`isDocumentPath` → `rec.files["index.html"]` in `serveNavigation`). For `rel` under `manual/`:
  - serve `rec.files[rel]` itself;
  - map a path ending in `/` to `<path>index.html`;
  - serve an unknown manual path with `manual/<lang>/index.html`, or `manual/en/index.html` if the language is
    unknown.
  - Lazy group fetch for an older active release: the files at `manual/…` on Pages are the latest release's, so
    the SHA check fails for pages that changed since. In that case, serve the live page from the network without
    caching. Its header shows which version it describes.
- **Electron (`apps/electron/src/routing.ts` `resolveRequest`).** `manual/<lang>/<page>.html` already resolves to
  the file. `manual/<lang>/` (trailing slash) currently falls back to the app's `index.html`, so it needs the same
  directory rule as the SW. Both rules get unit tests (SW logic: extract a pure helper; Electron:
  `apps/electron/test`).
- **Deploy and versioning.** A manual change ships in the web layer and changes the release manifest. It is
  therefore a user-visible change: **web patch bump** (CLAUDE.md). Mention it in release notes only when notable.
  Pages deploys on web tags. `pages-retain.mjs` keeps the files of the latest two releases; see above for older
  releases.

#### 2.4 Entry points in the app

- Help ▸ **User manual** (new command `help.manual`, group `help`, order 10). Opens `manualUrl("index", uiLang)`.
  - Web: opens in a new tab. In an installed PWA it opens in an app window, because the manual is in scope.
  - Electron: opens in its own app window (offline). That window has no menu bar, so it needs the drag bar (see
    the WCO note in memory). The shell injects it with `webContents.insertCSS` into the manual header, so the
    manual itself stays JS-free. External links in the manual open in the system browser through the existing
    handler.
- Context "?" links (small icon button, accessible name "Help: <topic>"). Add them only where a setting or dialog
  needs explanation: Settings sections (storage mode, AI provider, backup), the Import dialog, Link to another
  version, Debug information. Do not add them to the main toolbars.
- Quick start dialog: "Read the manual" link next to Close.
- **LaTeX add-on**: the manual has a full chapter in its table of contents. It covers `reviewable.sty` (options,
  the `comments=` file), `reviewable-merge` / `reviewable-attach`, SyncTeX files, and desktop File ▸ Send to LaTeX
  sources. Sources: spec §10 and `latex/reviewable/`. The Help ▸ LaTeX add-on dialog links to this chapter. The
  manual is the only new place for the add-on; there are still no LaTeX hints elsewhere in the app UI (owner
  decision of 2026-12-01).

### 3. B. In-app tutorial (trial)

#### 3.1 Entry points

- Open screen: a secondary button **Try with a sample PDF** under "Open a PDF". The Quick start card gets
  **Start tutorial**.
- Help ▸ **Interactive tutorial** (`help.tutorial`).
- URL `?tutorial=1` starts it on load, so the manual's "Try it in the app" button can link straight in.
- If a document is already open: on desktop the tutorial opens in a **new window** (`session/newWindow.ts`).
  Windows are independent sessions (§5), so the user's document stays untouched. On mobile, the current document
  is closed first; its notes are already saved, as with any close.
- iPhone/iPad: no change for now. In a Safari tab the open screen shows the install gate (`InstallGate`) instead
  of Open, so the tutorial button does not appear there either. It does appear in the installed app.

#### 3.2 Sample PDF

- A purpose-made PDF, not a test fixture: `apps/web/tutorial/src/tutorial-{en,ko}.tex` →
  `apps/web/public/tutorial/tutorial-{en,ko}.pdf`. It is built reproducibly the same way as fixtures
  (`SOURCE_DATE_EPOCH=0`) and committed. It stays small (< 150 KB, 3–4 pages).
- The PDF itself carries the exercises: a highlighted sentence that says "Select this sentence and press Q", a
  figure for area selection, a second page for page linking, a two-column passage. Other UI languages use the en
  PDF; the tour text around it is translated.
- It is part of `dist/`, so it lands in the release manifest and works offline and in Electron like any other app
  file.

#### 3.3 Isolation (no trace in the user's data)

The tutorial's notes are **always discarded**. To keep them, the user uses Copy or Save.

- A **tutorial session flag** (`tutorialMode` signal in `app/state.ts`) swaps the storage singletons for the
  session:
  - `notesStore` → `MemoryNotesStore` (new, implements `NotesStore`; lives only in memory).
  - PDF copies (`pdfCopies`) and file handles (`attachLocator`): no-ops.
  - Recent list: the tutorial document is never recorded.
  - `pending.ts` localStorage snapshots: skipped.
- Settings changed during the tour are real settings (the user may want to keep the theme they picked). The tour
  itself never changes settings.
- Copy / Save work for real, so the user sees the actual review output.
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

- Unit: topic registry ↔ built manual in every language (no dead anchors); `manual:check` rules; SW and Electron
  manual routing helpers; every step has strings in all languages; the engine's state machine (advance, back,
  missing target fallback).
- E2E (Playwright, desktop + mobile viewport):
  - run the full core path on the sample PDF; the copied output matches a snapshot;
  - the IndexedDB, Recent list and OPFS are untouched after the run;
  - with the SW active, `/pdf-reviewer/manual/<lang>/` is served as the manual, not the app;
  - the manual of the UI language opens **offline** (context set offline after precache).
  Before running: `npm run build`, and test on :4174 because :4173 may be another session's preview.
- Manual build in CI: fails on broken internal links, missing images, or a language over budget.

### 5. Phases (each phase is its own commit with a web version bump)

| Phase | Content | Bump |
|---|---|---|
| P0 | Feature inventory script, topic list, page outline (en). Docs only | none |
| P1 | Manual build plugin, SW + Electron manual routing, language groups, Help ▸ User manual, en + ko text | web minor (+ shell if routing changes ship there) |
| P2 | Tutorial engine, isolation, sample PDF, core path (desktop) | web minor |
| P3 | Manual in the other 7 languages, `manual:check` | web patch |
| P4 | Mobile path, optional chapters, context "?" links | web minor |
| P5 | Screenshot automation, "Try it in the app" links from the manual | web patch |

### 6. Decisions (owner, 2026-12-02)

1. Manual languages: **all UI languages**.
2. Path: `/pdf-reviewer/manual/` (no objection to the proposal).
3. LaTeX add-on: **included** in the manual, as its own chapter.
4. iPhone/iPad Safari tab: **deferred**. The install gate stays as it is.
5. Tutorial notes: **discarded**. Copy / Save is the way to keep them.
6. Offline manual: **required** (§2.3).

Still open: sample PDF languages. The proposal is en + ko, with the other languages using en. ja / zh PDFs would
need CJK fonts in the TeX build.

---

## 한국어 요약

상태: **설계만 있음, 구현 없음** (web 0.25.1). 2026-12-02 결정은 §6에 있다.

**두 가지 형태, 하나의 내용 체계.** 토픽 ID(`quote`, `export-copy`, `latex-sty` …)가 둘을 잇는다.
`apps/web/src/manual/topics.ts`에 등록하고, 앱은 `manualUrl(topicId, lang)`으로만 매뉴얼 주소를 만든다.
모든 언어에서 깨진 링크가 없는지 단위 테스트가 확인한다.

**A. 매뉴얼 하위 페이지** (`/pdf-reviewer/manual/<lang>/`)
- 원본은 `apps/web/manual/<lang>/*.md`. Vite 플러그인이 빌드 때 JS 없는 정적 HTML과 CSS 하나로 만든다.
  CSS는 `tokens.css`를 재사용해 테마가 앱과 같다.
- **언어: UI 언어 9개 전부.** en이 원본이다. 번역본은 어느 en 원본에서 번역했는지 해시를 기록한다.
  `manual:check`는 페이지나 앵커가 빠지면 오류로, 원본이 바뀐 뒤 번역이 낡으면 경고로 알린다.
  en → ko(소유자 검토) → 나머지 7개 순서로 작업한다.
- **LaTeX 애드온 장을 목차에 넣는다**: sty 옵션, comments 파일, merge/attach CLI, SyncTeX, 데스크톱의
  Send to LaTeX sources. 도움말 ▸ LaTeX 애드온 대화상자에서 이 장으로 연결한다. 앱 UI의 다른 곳에는
  여전히 LaTeX 안내를 넣지 않는다.
- 스크린샷은 언어별로 8–10장, 언어당 1.5 MB 이하로 만든다. **fixtures/와 튜토리얼 PDF만** 쓴다.
- **오프라인**: 매뉴얼은 웹 층(release manifest)에 포함되어 PWA와 Electron 모두에서 오프라인으로 열리고,
  실행 중인 버전과 항상 맞는다.
  - 9개 언어를 모두 미리 받으면 설치 용량이 커진다. 그래서 언어 그룹을 둔다. SW는 현재 UI 언어와 en만
    미리 받고, 다른 언어는 UI 언어를 바꾸거나 처음 열 때 받는다. Electron은 전부 받는다.
  - `sw.js`와 Electron `routing.ts`에서 `manual/` 경로를 앱 화면 대신 실제 파일로 내주게 고친다.
    디렉터리 경로는 `index.html`로 매핑한다.
  - 매뉴얼만 바꿔도 사용자에게 가는 웹 층이 바뀌므로 web patch를 올린다.
- 진입점: 도움말 ▸ 사용자 매뉴얼(웹은 새 탭, Electron은 드래그 바가 있는 앱 창), 설정과 대화상자에 필요한
  곳에만 "?" 링크, Quick start에 링크.

**B. 앱 안 체험판(튜토리얼)**
- 진입점: 첫 화면의 "샘플 PDF로 체험", Quick start 카드의 "튜토리얼 시작", 도움말 ▸ 대화형 튜토리얼,
  `?tutorial=1` 주소. iOS Safari 탭은 지금의 설치 안내 화면을 그대로 둔다(보류).
- 샘플 PDF는 en/ko로 재현 가능하게 빌드해 `public/tutorial/`에 커밋한다.
- **메모는 항상 버린다.** 메모리 저장소만 쓰고 PDF 사본, 최근 문서 목록, pending 스냅샷에는 아무것도
  남기지 않는다. 남기려면 Copy나 Save를 쓴다. "저장되지 않음" 배너를 계속 보여 준다.
- 투어 엔진: 단계는 선언형 데이터다. 사용자가 실제로 한 행동으로 다음 단계로 넘어간다. 오버레이는 모달이
  아니며, 대상 요소가 없으면 가운데 카드로 대체한다. 투어 문구는 모두 `t()`로 9개 언어에 번역한다.
- 핵심 경로는 약 5분이다: 인용(Q) → 메모 → 영역 선택 → 페이지 연동 → 전체 코멘트 → 태그와 서식 →
  Copy로 출력 형식 확인 → ? 단축키.

**단계**: P0 기능 목록과 목차 → P1 매뉴얼 빌드, 오프라인 라우팅, 언어 그룹, en+ko → P2 튜토리얼 →
P3 나머지 7개 언어 → P4 모바일, 선택 장, "?" 링크 → P5 스크린샷 자동화.

**남은 질문**: 샘플 PDF 언어. 제안은 en+ko이고 나머지 언어는 en PDF를 쓴다. ja/zh는 TeX 빌드에 CJK 글꼴이
필요하다.
