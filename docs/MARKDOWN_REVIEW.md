# Markdown review mode: design / Markdown 리뷰 모드: 설계

[English](#english) · [한국어 요약](#한국어-요약)

Status: **proposal, nothing implemented** (web 0.25.1). Open questions for the owner are in §9.

## English

### 0. Goal

Review a **Markdown document** the same way the app reviews a PDF: the document on the left, per-unit Markdown
notes on the right, and one review `.md` as output that a person or an LLM can act on. Input is Markdown, output is
Markdown, hence "Markdown → Markdown reviewer".

Typical inputs: a README, a spec or design doc (like the files in `docs/`), an LLM-written draft, a blog post.

Why it is worth having next to the PDF mode:

- **Exact locations.** In a PDF, `line N` is the app's own numbering (§4.4), which the author cannot see. In a
  `.md` file, `line N` is the line number in the author's editor, in `git diff`, and in what an LLM reads. A review
  can be applied mechanically.
- **Exact quotes.** The quote is the source text itself. No line reconstruction, no hyphen guessing (§4.5).
- **Easy re-linking.** A new version of the file can be matched by exact text search instead of the fuzzy PDF
  rematch (§4.8).

Non-goals (v1): editing the reviewed document in the app, live collaboration, Markdown flavours beyond
CommonMark + GFM, non-Markdown text files (possible later, see §8).

### 1. What the user sees

- **Open**: the open screen, drag and drop, File ▸ Open and Recent documents accept `.md` / `.markdown` next to `.pdf`.
  The app picks the mode from the file type. Everything else on screen (menus, notes pane, full view, export,
  AI, detachable panes, iPhone sheet) stays the same.
- **Left pane (document pane)**: v1 shows the **source**: a read-only CodeMirror view with line numbers and
  Markdown syntax highlighting (`@lang-markdown`, already a dependency). A **Formatted** view is v2 (§5).
- **Quote**: select text in the source view, press Quote (same button, shortcut and insertion rules as §4.5).
- **Units instead of pages**: the document is split into **sections** at headings (§2). PageUp/PageDown,
  `◀ 3 / 12 ▶`, note dots, the outline panel and the full view work on sections exactly as they do on pages.
- **Outline**: built from the headings (no extra work compared with the PDF outline).

### 2. Sections (the "page" of a Markdown document)

- A section starts at each ATX or setext heading of level ≤ **split level** (default 2, setting 1–6). Text before
  the first such heading is section 1 if it is not blank; otherwise section 1 is the first heading.
- Headings are found with `@lezer/markdown` (already a dependency), so `#` inside fences or HTML blocks is not
  a heading.
- A document with no heading at the split level is one section. That is fine: the note pane then behaves like a
  single long note, and line anchors still give every comment an exact place.
- Sections are numbered 1..n in document order. The data model is unchanged: `PageNotes` keyed by section number,
  `OVERALL_NOTE` (0) is still the overall comment.
- Why sections and not one note per file: per-unit notes, navigation and the "which part has comments" dots are
  the core of the app's UX; they need a unit. Why not fixed line chunks: chunk borders would cut paragraphs.

### 3. Output format (contract extension)

Same shape as §4.1. Differences are marked.

````
# review: design.md · M. Kwon · sha256:a1b2c3d4 · format:md        ← format:md instead of lineAlgo

Overall comment, as today.

---
[§2 Installation]                                                  ← section marker instead of [Np]
line 41-43                                                         ← line numbers of the whole file
```
npm install
npm run build
```
Also mention `npm ci`.

---
[§5 Configuration]
This section is hard to follow.

---
## Export history
- 2026-12-02T14:03+09:00 · M. Kwon · sha256:a1b2c3d4
````

- **Section marker** `[§<n> <heading text>]`. The parser reads only `<n>`; the heading text is for humans and LLMs
  and may be stale or edited by hand. Regex: `^\[§(\d+)(?: .*)?\]$`. The PDF marker `[Np]` stays as it is.
- **Line numbers are file-global**, 1-based, counted after line-ending normalisation (below). Not per section:
  global numbers are what editors, diffs and LLMs use, and they stay valid if the split level changes.
- **Header**: `format:md` replaces `lineAlgo:<n>`. The parser already ignores unknown header tokens. Older app
  versions do not know the `[§n]` marker, so a Markdown review is only importable by a version with this mode;
  importing it while a PDF is open is refused with a message ("This review is for a Markdown file").
- **Hash**: SHA-256 of the text **after** decoding UTF-8, stripping a BOM and turning CRLF / CR into LF. The same file
  checked out on Windows (`autocrlf`) and macOS must get the same hash and the same line numbers.
- **Quote fence**: unchanged rule (`fenceFor`, longest backtick run + 1, min 3), which already handles Markdown
  that contains its own fences.
- `area` quotes do not exist in this mode. `src` is not needed (the line is already the source line).
- **Comment id** (§4.3): `<slug>-s<section>-l<start>-<hash6>`.

### 4. Reuse map

| Part | Reuse | Change |
|---|---|---|
| Notes editor, cards, formatting toolbar, tags | as is | — |
| `parseNote` / quote blocks (`blocks.ts`) | as is | — |
| Export / import (`format.ts`) | extend | section marker, `format:md`, hash input |
| Full view, copy / save, export history | as is | file name `<name>.review.<slug>.md` (unchanged rule) |
| Storage, recent documents | extend | record a document kind; key stays (hash, reviewId) |
| Email output (`email.ts`) | extend | `{page}` → section number and heading; line numbers are always "printed" (the author sees them) |
| AI features | extend | context can include the whole file or the section, cheaply |
| Detachable panes, iPhone sheet | as is | the document pane hosts CodeMirror instead of pdf.js |
| Outline panel | extend | headings instead of the PDF outline |
| Rematch (§4.8) | replace | exact text search of each quote in the new version (§6) |
| Area select, line overlay, printed line number detection, PDF storage modes | n/a | hidden in this mode |
| LaTeX add-on, SyncTeX | n/a | hidden in this mode |

Code shape: a `DocumentSource` interface beside the PDF pane (`kind`, `fileName`, `sha256`, `unitCount`,
`unitOf(line)`, `unitLabel(n)`, `quoteFromSelection()`), with `pdf/` and a new `markdown/` as the two
implementations. Most notes code only needs the unit count and labels. This is also the moment to check the
"large modules" entries in docs/MAINTENANCE.md that touch the PDF / notes boundary.

### 5. Formatted view (v2)

- A toggle on the document pane: **Source / Formatted**, like the existing Markdown / Formatted switch of the notes.
- Rendered from the `@lezer/markdown` syntax tree by our own small renderer. **Raw HTML is shown as text, not
  rendered**, so no sanitiser dependency is needed and no script can run.
- **Images and links**: remote images are not loaded (a placeholder with the URL, click to load once). Loading them
  would contact a server and could act as a tracking pixel. Relative images are shown only in Electron or when the
  user opened a folder (later).
- **Quoting in the formatted view**: the selection is mapped to the source blocks it touches (each rendered block
  keeps its source line range). The quote is the **source text** of those lines, trimmed to the selected words when
  they can be found exactly in the source; otherwise the whole lines. Lines come from the source, always.
- Note that docs/INITIAL_PROMPT.md §0 excludes "rendering Markdown to HTML" for the **notes**. This view renders the
  **reviewed document**, which is a different thing; still listed in §9 for the owner to confirm.

### 6. New version of the same file (re-link)

- Same principle as §4.8: a review belongs to one hash; the app never carries notes over by itself.
- On import with a different hash, each quote is searched **exactly** in the new text (after the same line-ending
  normalisation). One hit: move it (new line numbers, new section). Several hits: take the one nearest to the old
  line. No hit: fall back to the existing fuzzy matcher on lines, then "not found". The result screen is the
  existing rematch screen.
- Electron (later, E3): watch the opened file and offer "The file changed on disk. Re-link the review?".

### 7. Edit suggestions (v3, optional)

GitHub-style suggestions turn the review into something that can be applied directly:

````
line 41-43
```
npm install
npm run build
```
```suggestion
npm ci
npm run build
```
Use `ci` in CI.
````

- A `suggestion` fence right after a quote (like the `latex` fence in §4.3) holds the replacement text.
- File ▸ **Apply suggestions…** writes `<name>.revised.md` (or shows a unified diff to copy). Only suggestions whose
  quote still matches its lines exactly are applied; the rest are listed. The original file is never overwritten.
- LLMs can read and write this format without any explanation, so a round trip "review → LLM → revised file → review
  again" works.

### 8. Phases

| Step | Content | Depends on |
|---|---|---|
| **M1** | Open `.md`, source view, sections, quote, notes, export / import with `format:md`, recent documents | — |
| **M2** | Re-link by exact text, email output for sections, AI context | M1 |
| **M3** | Formatted view (own renderer, no raw HTML, no remote images) | M1 |
| **M4** | Edit suggestions and Apply suggestions | M1 |
| later | Other text files (`.txt`, `.tex` source, code) with the same source view; Electron file watch | M1 |

M1 needs **no new npm package** (CodeMirror and `@lezer/markdown` are already in `apps/web`). M3 does not either if
we keep our own renderer.

### 9. Open questions for the owner

1. **Unit**: heading sections (default split level 2) as proposed, or one note for the whole file?
2. **Marker**: `[§3 Installation]`, or something else (`[s3]`, `[## Installation]`)?
3. **Line numbers**: file-global (proposed) or per section like PDF pages?
4. **Formatted view**: wanted at all (M3)? It touches the "no Markdown rendering" line in §0 of the spec.
5. **Suggestions (M4)**: wanted, and should Apply write a new file or only show a diff?
6. **Scope**: Markdown only, or "any text file" from the start?

---

## 한국어 요약

**상태: 제안만, 구현 없음** (web 0.25.1). 결정할 것은 아래 "결정할 것"에 있습니다.

- **목표**: PDF처럼 `.md` 문서도 리뷰합니다. 왼쪽에 문서, 오른쪽에 단위별 메모, 결과는 리뷰 `.md` 하나.
  입력도 Markdown, 출력도 Markdown입니다.
- **PDF보다 나은 점**: `line N`이 작성자 편집기, `git diff`, LLM이 보는 줄 번호와 같습니다. 인용은 원문 그대로라
  줄 복원이 필요 없고, 새 판에 다시 연결할 때도 정확한 텍스트 검색으로 됩니다.
- **화면**: 열기 화면과 최근 문서가 `.md`도 받습니다. 왼쪽은 v1에서 **원문 보기**(읽기 전용 CodeMirror, 줄 번호,
  문법 색). 나머지 화면은 그대로입니다.
- **페이지 대신 절**: 제목(기본 H1–H2, 설정 가능)에서 나눕니다. PageUp/Down, 메모 점, 아웃라인, 전체 보기가
  절 단위로 동작합니다. 제목이 없으면 절 하나입니다. 데이터 모델(`PageNotes`, `OVERALL_NOTE`)은 그대로입니다.
- **출력 형식**: §4.1과 같은 모양에 세 가지만 다릅니다. 절 표시 `[§2 Installation]`(파서는 번호만 읽음),
  줄 번호는 파일 전체 기준, 헤더에 `lineAlgo` 대신 `format:md`. 해시는 UTF-8 디코딩, BOM 제거, CRLF→LF 후의
  텍스트로 계산해 Windows와 macOS에서 같게 나옵니다. 영역 인용은 없습니다.
- **재사용**: 메모 편집기, 블록 문법, 전체 보기, 복사/저장/이력, 분리 창, iPhone 시트는 그대로. 내보내기/가져오기,
  저장소(문서 종류 기록), 이메일 출력, AI 문맥, 아웃라인은 확장. 재매칭은 정확 검색으로 교체. 영역 선택, 줄 번호
  오버레이, LaTeX 애드온은 이 모드에서 숨김. 코드는 PDF pane 옆에 `DocumentSource` 인터페이스를 두고
  `pdf/`와 새 `markdown/`이 구현하는 구조입니다.
- **서식 보기(v2)**: 원문/서식 전환. `@lezer/markdown` 구문 트리로 직접 그리고, **HTML은 글자로 보여 주며**
  원격 이미지는 불러오지 않습니다(누르면 한 번 불러옴). 서식 보기에서 인용해도 줄 번호와 인용은 원문에서 가져옵니다.
- **수정 제안(v3, 선택)**: 인용 다음에 ```` ```suggestion ```` 펜스로 바꿀 텍스트를 적고, 파일 ▸ 제안 적용…이
  `<이름>.revised.md`나 diff를 만듭니다. 원본은 덮어쓰지 않습니다.
- **단계**: M1 원문 보기·절·인용·내보내기 → M2 재연결·이메일·AI → M3 서식 보기 → M4 수정 제안. M1과 M3는 **새 npm
  패키지가 필요 없습니다**(CodeMirror와 `@lezer/markdown`이 이미 있음).

### 결정할 것

1. 단위: 제목 기준 절(기본 H2까지)인가, 파일 전체를 메모 하나로 볼 것인가
2. 절 표시: `[§3 Installation]`인가, 다른 형태인가
3. 줄 번호: 파일 전체 기준(제안)인가, PDF처럼 단위 안 기준인가
4. 서식 보기(M3)가 필요한가. 지시서 §0의 "Markdown 렌더링 안 함"과 관련됩니다
5. 수정 제안(M4)이 필요한가. 적용 결과는 새 파일인가 diff만인가
6. 범위: Markdown만인가, 처음부터 텍스트 파일 전반인가
