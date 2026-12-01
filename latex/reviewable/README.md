# reviewable.sty

*[한국어 설명은 아래에 있습니다.](#한국어)*

`reviewable.sty` makes a LaTeX PDF *reviewable* by [PDF Reviewer](https://isaack.dev/pdf-reviewer/):
it embeds an invisible source map in the PDF, so that a quote taken from the PDF can be
cited with its source range (`line 12 · src chapters/ch07.tex:140-147`) without a separate
SyncTeX file. The package adds no visible output and does not change the layout.

- Download: <https://isaac-kwon.github.io/pdf-reviewer/latex/latest.zip>
  (versioned archives: `…/latex/reviewable-<version>.zip`)
- License: MIT (see `LICENSE`)

## Installation and use

Put `reviewable.sty` next to your main `.tex` file (or into `TEXMFHOME/tex/latex/reviewable/`)
and load it:

```latex
\usepackage{reviewable}                 % = [mode=review, source=none]
\reviewabledoc{my-thesis}               % optional: document id (default: \jobname)
\reviewableversion{2f9c1e7}             % optional: e.g. a git commit
```

Build as usual with `latexmk` (pdfLaTeX, XeLaTeX or LuaLaTeX). The map uses the positions of
the previous run, which latexmk handles automatically: it reruns until the aux file is stable,
and the last run attaches the final map. With manual builds, run LaTeX at least twice.

### Options (key-value only)

| Option | Values | Meaning |
|---|---|---|
| `mode` | `review` (default), `final` | `final`: the package does nothing at all (no attachment; `\reviewmark` prints nothing). |
| `source` | `none` (default), `embed` | `embed`: also attach every recorded source file under its relative path, listed in `sources`. Your sources then travel with the PDF. |

Only the package's own options are read. Class options such as `\documentclass[final]{…}`
do not affect it.

`\reviewmark{<id>}` is the marker that `reviewable-merge --mark` inserts into the sources. In
this version it prints nothing (it is reserved for drawing review marks later).

## What is recorded

The PDF gets an attachment `reviewable-map.json` (an entry of the catalog's `/Names
/EmbeddedFiles` name tree, which is what `pdf.js` `getAttachments()` reads), and the same file
is written as `\jobname-reviewable-map.json`:

```json
{
  "reviewable": 1,
  "doc": "my-thesis",
  "version": "2f9c1e7",
  "granularity": "paragraph",
  "boxes": [
    { "page": 12, "x0": 72.0, "y0": 520.0, "x1": 523.0, "y1": 610.4,
      "file": "chapters/ch07.tex", "line0": 140, "line1": 147, "kind": "para" }
  ],
  "sources": ["main.tex", "chapters/ch07.tex"]
}
```

- `page`: absolute page number (1 = first page of the PDF, not `\thepage`).
- `x0 y0 x1 y1`: PDF user space in bp, origin at the bottom-left corner.
- `kind`: `para` (paragraph), `math` (display math), `frame` (a beamer slide).
- A paragraph gives one box per page and column it occupies: horizontally the text column
  (indented like the paragraph in lists, `\linewidth` wide), vertically from its first to its
  last line. All boxes of a paragraph carry the same `line0`–`line1`.
- Display math (`equation`, `equation*`, `\[ \]`, `align`, `gather`, `multline`, `flalign`,
  `alignat`, with or without `*`) also gets a `math` box. Inline math does not; it is covered
  by its paragraph.
- In beamer, each slide gets a `frame` box covering the page, with the line range of its
  frame (overlays of one frame share the range).
- `file` is relative to the main file's folder. Only real sources are recorded (`.tex`,
  `.ltx`, `.latex` files below the working directory); generated files (`.toc`, `.bbl`,
  `.vrb`, …), files from the TeX installation and absolute paths are never recorded.
- No time stamps and no absolute paths are written, so latexmk converges.

With pdfLaTeX the package also sets `\pdfgentounicode=1` and loads `glyphtounicode` (unless
the document already enabled it), so that ligatures and symbols copy correctly.

## How it works

The paragraph hooks of the LaTeX kernel (`para/begin`, `para/end`) put two invisible markers
into every paragraph: a position record (`\zref@savepos`, written to the aux file when the
page is shipped out, with the absolute page number) at the start and one at the end. Display
math is marked through `\dollardollar@begin`/`\dollardollar@end`, beamer frames through the
`frame` environment hooks. At `\begin{document}` the records of the previous run are turned
into boxes and the map is written and attached.

The markers never change the layout: they take no space, are not legal breakpoints, keep
character protrusion (microtype) intact, and a paragraph that would otherwise be empty (for
example `\noindent` directly followed by a blank line, or the text after a display that ends
a paragraph) is cleaned up so that TeX still discards it. Nothing is recorded inside the
output routine (running heads and feet). The test suite compares every page of a build with
the package against a build without it.

## Limitations

- **Paragraph granularity.** A box covers a whole paragraph; the map cannot tell which source
  line produced which output line.
- **Bodies read as macro arguments** (beamer `frame`, `\caption`, `\footnote`, amsmath
  environments, `tabularx`, …): `\inputlineno` points at the *end* of the argument, so the
  range is the whole structure (a beamer slide gets its whole frame; a footnote gets the line
  where its argument ends).
- `line1` is the line where the paragraph ended, usually the blank line after it (one line
  more than strictly needed). A paragraph that ends in another file (a chapter file without a
  trailing blank line) gets the range up to the end of its own file.
- One-line captions are typeset in a box, not as a paragraph, and get no box of their own.
- Math boxes of amsmath alignments are bounded by the text lines around them; when a display
  starts or ends a paragraph, the missing edge comes from the nearest recorded position.
- Paragraph boxes span the column width (`\linewidth`), not the actual text of each line.
  Paragraphs inside boxes (minipage, `\parbox`, tabular p-columns) use the box's width.
  multicol columns are detected from `\columnwidth`.
- **XeLaTeX with character protrusion** (microtype's default): XeTeX skips only adjust
  material when it looks for the first character of a line, so the markers go into
  `\vadjust`. Such markers cannot be removed again, so an *empty* `\noindent` paragraph (or
  `\noindent` directly followed by a display) gains an empty line. Avoid these, or switch
  protrusion off for XeLaTeX. pdfLaTeX and LuaLaTeX are not affected.
- **XeLaTeX without a page size** (no `geometry`, `hyperref`, …): xdvipdfmx then uses its
  default paper; the package reads it from TeX Live's `pdftexconfig.tex` (as set by
  `tlmgr paper`), else assumes A4.
- Source file names must not contain `\ % # { } " :`; such files are not recorded.
- `\nofiles`: nothing is recorded.

## Compatibility

- LaTeX kernel 2021-06-01 or newer. With an older kernel, and in DVI mode (`latex`,
  `dvilualatex`), the package silently does nothing (one info line in the log) and the
  document builds as before.
- pdfLaTeX and LuaLaTeX in PDF mode, XeLaTeX (xdvipdfmx).
- Tested with article (one and two columns), report (twoside, table of contents,
  bibliography, fancyhdr), beamer (16:9, overlays, fragile frames), Korean documents (kotex
  with XeLaTeX and LuaLaTeX), amsmath, amsthm, hyperref, microtype (also T1 fonts with
  protrusion), multicol, tabularx, minipage and margin notes, `\include`, and
  `\DocumentMetadata` (then the attachment is added through the l3 PDF management interface;
  otherwise `embedfile` is used with pdfTeX/LuaTeX and dvipdfmx specials with XeTeX).
- Requires `zref` (savepos, abspage) and, without `\DocumentMetadata`, `embedfile`; both are
  part of every TeX distribution.

## Tests

```sh
node latex/reviewable/test/run-tests.mjs            # all documents, all engines
node latex/reviewable/test/run-tests.mjs --only article --engine lualatex --keep
```

For every test document and engine the runner builds the document with latexmk with and
without the package and checks: (a) clean build, convergence, no warnings caused by the
package; (b) identical page count and text positions; (c) the attachment and its schema;
(d) that a sentence quoted from an `\input` chapter lies in a box with the right file and
line range; (e) no absolute paths or user names in the map or attachments; (f) DVI mode and
an old kernel (`latexrelease` rollback) build with the package doing nothing. It needs TeX
Live with latexmk and `pdfjs-dist` installed at the repository root.

`node latex/reviewable/build-zip.mjs` builds `dist/reviewable-<version>.zip` and
`dist/latest.zip`.

---

## 한국어

`reviewable.sty`는 LaTeX로 만든 PDF를 [PDF Reviewer](https://isaack.dev/pdf-reviewer/)에서
"리뷰 가능한 PDF"로 만들어 줍니다. PDF 안에 보이지 않는 원본 위치 지도를 넣어, PDF에서 긁어 온
인용문에 synctex 파일 없이도 원본 범위(`line 12 · src chapters/ch07.tex:140-147`)를 붙일 수
있게 합니다. 보이는 출력은 하나도 더하지 않고 레이아웃도 바꾸지 않습니다.

- 내려받기: <https://isaac-kwon.github.io/pdf-reviewer/latex/latest.zip>
  (버전별: `…/latex/reviewable-<버전>.zip`)
- 라이선스: MIT (`LICENSE` 참고)

### 설치와 사용

`reviewable.sty`를 메인 `.tex` 옆(또는 `TEXMFHOME/tex/latex/reviewable/`)에 두고 불러옵니다.

```latex
\usepackage{reviewable}                 % = [mode=review, source=none]
\reviewabledoc{my-thesis}               % 선택: 문서 id (기본값 \jobname)
\reviewableversion{2f9c1e7}             % 선택: 예) git 커밋
```

평소처럼 `latexmk`로 빌드합니다(pdfLaTeX, XeLaTeX, LuaLaTeX). 지도는 직전 실행의 위치를 쓰므로
latexmk가 aux 파일이 안정될 때까지 다시 돌리고, 마지막 실행이 최종 지도를 첨부합니다. 손으로
빌드할 때는 최소 두 번 실행하세요.

#### 옵션 (key-value만)

| 옵션 | 값 | 뜻 |
|---|---|---|
| `mode` | `review`(기본), `final` | `final`: 아무것도 하지 않습니다(첨부 없음, `\reviewmark`도 출력 없음). |
| `source` | `none`(기본), `embed` | `embed`: 기록된 원본 파일도 상대 경로 이름으로 첨부하고 `sources`에 나열합니다. 원본이 PDF와 함께 나갑니다. |

패키지 자신의 옵션만 읽습니다. `\documentclass[final]{…}` 같은 클래스 옵션은 영향을 주지 않습니다.

`\reviewmark{<id>}`는 `reviewable-merge --mark`가 원본에 넣는 표식입니다. 이 버전에서는 아무것도
출력하지 않습니다(나중에 리뷰 표식을 그리는 데 씁니다).

### 기록하는 것

PDF에 첨부 파일 `reviewable-map.json`이 들어갑니다(카탈로그의 `/Names /EmbeddedFiles` 이름 트리,
`pdf.js`의 `getAttachments()`가 읽는 형식). 같은 내용이 `\jobname-reviewable-map.json`으로도
저장됩니다. 형식은 위 영어 설명의 JSON 예시와 같습니다.

- `page`: 절대 쪽 번호(PDF의 첫 쪽 = 1, `\thepage`가 아님).
- `x0 y0 x1 y1`: PDF 사용자 공간의 bp, 원점은 왼쪽 아래.
- `kind`: `para`(문단), `math`(디스플레이 수식), `frame`(beamer 슬라이드).
- 문단은 차지하는 쪽·단마다 상자 하나가 됩니다. 가로는 본문 단(목록 안에서는 들여쓴 만큼,
  너비 `\linewidth`), 세로는 첫 줄부터 끝 줄까지입니다. 한 문단의 상자들은 같은 `line0`–`line1`을
  가집니다.
- 디스플레이 수식(`equation`, `\[ \]`, `align`, `gather`, `multline`, `flalign`, `alignat`과
  별표판)은 `math` 상자도 받습니다. 인라인 수식은 문단 상자로 대신합니다.
- beamer는 슬라이드마다 쪽 전체를 덮는 `frame` 상자를 받고, 범위는 그 frame 전체입니다
  (한 frame의 오버레이들은 같은 범위).
- `file`은 메인 파일 폴더 기준 상대 경로입니다. 실제 원본(`.tex`, `.ltx`, `.latex`, 작업 폴더
  아래)만 기록하고, 생성 파일(`.toc`, `.bbl`, `.vrb` 등), TeX 설치본의 파일, 절대 경로는 기록하지
  않습니다.
- 빌드 시각이나 절대 경로를 쓰지 않으므로 latexmk가 수렴합니다.

pdfLaTeX에서는 합자와 기호가 올바르게 복사되도록 `\pdfgentounicode=1`과 `glyphtounicode`도
켭니다(문서가 이미 켰으면 그대로 둠).

### 동작 방식

LaTeX 커널의 문단 훅(`para/begin`, `para/end`)이 문단마다 보이지 않는 표식 두 개(시작과 끝)를
넣습니다. 표식은 `\zref@savepos` 위치 기록으로, 쪽이 출력될 때 절대 쪽 번호와 함께 aux 파일에
써집니다. 디스플레이 수식은 `\dollardollar@begin`/`@end`로, beamer frame은 `frame` 환경 훅으로
기록합니다. `\begin{document}`에서 직전 실행의 기록을 상자로 바꿔 지도를 쓰고 첨부합니다.

표식은 레이아웃을 바꾸지 않습니다. 자리를 차지하지 않고, 줄·쪽 나눔 지점이 되지 않으며,
microtype의 글자 돌출을 그대로 두고, 비어 있어야 할 문단(`\noindent` 다음 빈 줄, 문단을 끝내는
수식 뒤의 빈 부분 등)은 표식을 치워 TeX가 그대로 버리게 합니다. 출력 루틴(머리말·꼬리말) 안에서는
기록하지 않습니다. 테스트는 패키지를 넣은 빌드와 뺀 빌드의 모든 쪽을 비교합니다.

### 한계

- **문단 단위입니다.** 문단 안의 각 출력 줄이 원본 몇 번째 줄에서 왔는지는 알 수 없습니다.
- **본문을 인자로 통째 읽는 곳**(beamer `frame`, `\caption`, `\footnote`, amsmath 환경,
  `tabularx` 등)에서는 `\inputlineno`가 인자의 *끝* 줄을 가리키므로 범위가 그 구조 전체가 됩니다
  (beamer 슬라이드는 frame 전체, 각주는 인자가 끝나는 줄).
- `line1`은 문단이 끝난 줄로, 보통 문단 뒤의 빈 줄입니다(엄밀히 필요한 것보다 한 줄 많음).
  다른 파일에서 끝나는 문단(끝에 빈 줄이 없는 장 파일)은 자기 파일의 끝 줄까지를 범위로 받습니다.
- 한 줄짜리 캡션은 문단이 아니라 상자로 조판되므로 따로 상자를 받지 않습니다.
- amsmath 정렬 수식의 상자는 앞뒤 본문 줄로 경계를 정하고, 수식이 문단을 시작하거나 끝내면 빠진
  쪽 경계를 가장 가까운 기록 위치에서 가져옵니다.
- 문단 상자는 각 줄의 실제 글자 폭이 아니라 단 폭(`\linewidth`)입니다. 상자 안의 문단(minipage,
  `\parbox`, 표의 p 열)은 그 상자의 폭을 씁니다. multicol의 단은 `\columnwidth`로 찾습니다.
- **글자 돌출(microtype 기본값)을 쓰는 XeLaTeX**: XeTeX는 줄의 첫 글자를 찾을 때 adjust 자료만
  건너뛰므로 표식을 `\vadjust`에 넣습니다. 이 표식은 지울 수 없어서, *비어 있는* `\noindent`
  문단(또는 `\noindent` 바로 뒤의 디스플레이 수식)에 빈 줄이 하나 생깁니다. 이런 구성을 피하거나
  XeLaTeX에서 돌출을 끄세요. pdfLaTeX와 LuaLaTeX는 해당하지 않습니다.
- **쪽 크기를 정하지 않은 XeLaTeX**(`geometry`, `hyperref` 등이 없음): xdvipdfmx가 기본 용지를
  쓰므로, TeX Live의 `pdftexconfig.tex`(`tlmgr paper`로 정해짐)에서 읽고 없으면 A4로 봅니다.
- 파일 이름에 `\ % # { } " :`가 들어 있으면 기록하지 않습니다.
- `\nofiles`이면 아무것도 기록하지 않습니다.

### 호환성

- LaTeX 커널 2021-06-01 이상. 더 오래된 커널과 DVI 모드(`latex`, `dvilualatex`)에서는 로그에
  정보 한 줄만 남기고 조용히 아무것도 하지 않으며, 문서는 그대로 빌드됩니다.
- PDF 모드의 pdfLaTeX와 LuaLaTeX, XeLaTeX(xdvipdfmx).
- article(1단, 2단), report(양면, 목차, 참고문헌, fancyhdr), beamer(16:9, 오버레이, fragile
  frame), 한글 문서(XeLaTeX·LuaLaTeX의 kotex), amsmath, amsthm, hyperref, microtype(돌출을 쓰는 T1
  글꼴 포함), multicol, tabularx, minipage와 여백 노트, `\include`, `\DocumentMetadata`(이때는 l3 PDF
  management로 첨부, 아니면 pdfTeX/LuaTeX는 `embedfile`, XeTeX는 dvipdfmx special)로 시험했습니다.
- `zref`(savepos, abspage)와, `\DocumentMetadata`가 없을 때 `embedfile`이 필요합니다. 둘 다 모든
  TeX 배포판에 들어 있습니다.

### 테스트

`node latex/reviewable/test/run-tests.mjs`가 시험 문서마다, 엔진마다 패키지를 넣은 빌드와 뺀
빌드를 latexmk로 만들고 다음을 확인합니다. (a) 오류 없이 수렴하고 패키지 탓 경고가 없음,
(b) 쪽 수와 텍스트 위치가 같음, (c) 첨부와 스키마, (d) `\input`한 장의 문장을 인용하면 맞는 파일과
줄 범위의 상자 안에 있음, (e) 지도와 첨부에 절대 경로나 사용자 이름이 없음, (f) DVI 모드와 오래된
커널(`latexrelease` 되돌리기)에서 패키지가 아무것도 하지 않고 빌드됨. latexmk가 있는 TeX Live와
저장소 루트의 `pdfjs-dist`가 필요합니다.

`node latex/reviewable/build-zip.mjs`는 `dist/reviewable-<버전>.zip`과 `dist/latest.zip`을 만듭니다.

라이선스: MIT.
