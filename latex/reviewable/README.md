# reviewable.sty

*[한국어 설명은 아래에 있습니다.](#한국어)*

`reviewable.sty` makes a LaTeX PDF *reviewable* by [PDF Reviewer](https://isaack.dev/pdf-reviewer/):
it embeds an invisible source map in the PDF, so that a quote taken from the PDF can be
cited with its source range (`line 12 · src chapters/ch07.tex:140-147`) without a separate
SyncTeX file. The package adds no visible output and does not change the layout (except for the
review marks that `reviewable-merge --mark` inserts and the review comments that the option
`comments` shows, both on request).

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
| `granularity` | `paragraph` (default), `line` | `line`: one box per output line with the source lines of that line (LuaLaTeX only; see below). With pdfLaTeX, XeLaTeX and in beamer the option is accepted and the map stays at paragraph granularity. |
| `comments` | a file name | Show the review comments of this file in the PDF (see below). |

Only the package's own options are read. Class options such as `\documentclass[final]{…}`
do not affect it.

### Review marks: `\reviewmark{<id>}`

`reviewable-merge --mark` puts a line `\reviewmark{<id>}%` after each comment block it inserts.
In `mode=review` the package draws it: a small superscript with the last part of the id (the
quote hash, e.g. `a1b2c3`) before the text it refers to and, in the main text column, the id in
the right margin (left with `\reversemarginpar`). The margin note is not a float, so any number
of marks fit on a page. Inside boxes (minipage, `\parbox`, tabular cells, floats), in two-column
documents, in beamer and in math only the superscript is drawn. A mark between paragraphs waits
for the start of the next paragraph (after the label of a list item). Only the ASCII characters
of the id are printed (a reviewer name in another script is left out). In `mode=final`, in DVI
mode and with an old kernel `\reviewmark` prints nothing. Marks are visible on purpose, so they
change the layout; remove them with `reviewable-merge --remove`.

### Review comments in the PDF: `comments=<file>`

```latex
\usepackage[comments=paper.review.md]{reviewable}   % a review file of PDF Reviewer
\usepackage[comments=main-review.tex]{reviewable}   % a comments file (app, reviewable-merge --comments)
```

With this option the build shows the comments of a review in the PDF. The `.tex` sources are
not touched: remove the option (or use `mode=final`) and the document is as before.

- **Input.** A file ending in `.md` is read as a review file (the format the app exports: page
  blocks `---` + `[Np]`, quote head lines `line … · src <file>:<line>` with the quote in a fence;
  `latex` fences and the export history are skipped). Any other file is a *comments file*, one
  line per comment (UTF-8; written by the desktop app or by `reviewable-merge --comments`):

  ```latex
  \ReviewableCommentsFile{1}{<reviewed PDF>}{<authors>}
  \ReviewableComment{<label>}{<file>}{<line0>}{<line1>}{<page>}{<quote>}{<body>}
  ```

  `<file>`, `<line0>`, `<line1>` are empty for a comment without a place, `<page>` is the page of
  the reviewed PDF; `<quote>` and `<body>` are plain text with the TeX special characters
  written as `\textbackslash{}`, `\{`, `\}`, `\$`, `\&`, `\#`, `\%`, `\_`,
  `\textasciicircum{}`, `\textasciitilde{}`, `\textless{}`, `\textgreater{}`, `\textbar{}`, and
  `\par` between paragraphs. Both commands do nothing anywhere else. A missing file gives one
  warning and nothing else.
- **Labels** `R1`, `R2`, … follow the review: pages ascending, on each page the page comment
  first, then the quotes.
- **Place.** A comment needs a source position: the `src` field of its quote head line (quotes
  taken from a PDF built with this package have one), or the file and line of the comments
  file. It goes to the start of the first paragraph of that file, as recorded in the previous
  run, whose line range contains the line; without one (first run, a line between paragraphs)
  to the first paragraph that begins in that file at or after the line. TeX does not search
  for the quoted text: when the review has no `src` fields, or the sources have changed since
  the review, use `reviewable-merge --comments`, which finds the quotes in the sources, and give
  its comments file. Page comments and comments without a position are only listed.
- **Drawing.** A small superscript label at the start of the paragraph (after the indentation or
  the item label). In the main text column also a note in the margin (right; left with
  `\reversemarginpar`, the outer margin with `twoside`): the label and the comment in tiny type,
  at most eight lines (a longer comment ends with an ellipsis). The notes of a page are stacked
  so that they never overlap; they are moved down below the note above, and up again when they
  would run below the text block. Inside boxes and floats, in two-column documents, in beamer
  and in math only the label is drawn. At the end of the document a list *Review comments* (a
  `\section*`, `\chapter*` in classes with chapters, in beamer a last frame with
  `allowframebreaks`): each label with its source position (`file:line`), the page of the
  reviewed PDF (`p. N`), the start of the quote (two lines) and the whole comment. With hyperref
  the labels and the list entries link to each other.
- **Text.** TeX special characters print as themselves. UTF-8 text works with all three engines;
  with pdfLaTeX a character that inputenc does not know prints as `?` instead of stopping the
  build (Korean needs kotex or a similar package, as for the document itself).
- None of the comment text is recorded in the source map.
- Like cross-references, places and stacking use the previous run: latexmk reruns until the aux
  file is stable (usually two to four runs) and rebuilds when the review file changes.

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

### Line granularity (LuaLaTeX, `granularity=line`)

LuaTeX can store the SyncTeX tag (input file) and source line in every glyph node. With
`granularity=line` the package switches this on for glyphs only (`tex.set_synctex_mode(4)`; no
`.synctex` file is written — when you build with `-synctex=1` yourself, SyncTeX stays as it is and
the tags of the interword spaces are used instead). After each paragraph is broken into lines, a
`post_linebreak_filter` reads the source lines of the glyphs of each line and marks the line box
with an attribute (the lines themselves are not changed); at shipout the page is walked like
the PDF backend does to find each marked line's position. Tags are mapped to file names through
the package's own file tracking. The map then says `"granularity": "line"` and has one `para`
box per output line: `x0`–`x1` is the line box, `y0`–`y1` its depth and height around the
baseline, `line0`–`line1` the smallest and largest source line of its glyphs (a line usually
shows text from one or two source lines). Paragraphs whose lines got no line box keep their
paragraph box, and display math keeps its `math` box. Text read as a macro argument has the
same limitation as below (the argument's last line).

## Attachments

| Name | Written by | Format |
|---|---|---|
| `reviewable-map.json` | `reviewable.sty` | The source map (JSON, schema above), UTF-8. |
| `<relative path>.tex` | `reviewable.sty` with `source=embed` | The source files, byte for byte, named by their path relative to the main file (listed in the map's `sources`). |
| `reviewable-synctex.gz` | `reviewable-attach` (after the build) | The build's SyncTeX file, gzip-compressed, with every `Input:<tag>:<path>` line rewritten to the path relative to the main file's folder. Inputs outside that folder (TeX installation, absolute paths) and generated files (anything but `.tex`, `.ltx`, `.latex`) are removed; records with such a tag refer to no input and must be ignored. The `!<offset>` byte-offset records are recomputed. MIME type `application/gzip`. |

All attachments are entries of the catalog's `/Names /EmbeddedFiles` name tree (read them with
pdf.js `getAttachments()` / `getAttachmentContent(name)`; the key is the file name).

### `reviewable-attach`: SyncTeX inside the PDF (any engine)

For line-level positions with pdfLaTeX or XeLaTeX (or to give readers the full SyncTeX data),
the npm package `reviewable-merge` has a second command. Build with SyncTeX, then attach:

```sh
latexmk -pdf -synctex=1 main.tex
npx reviewable-attach main.pdf            # reads main.synctex.gz next to it
```

Options: `--synctex <file>` (default `<pdf>.synctex.gz` or `.synctex`), `--main <main.tex>`
(paths are made relative to its folder; default: the first input of the SyncTeX file),
`--out <file>` (default: update the PDF in place), `-q`. The PDF is changed by an incremental
update (the original bytes stay, new objects are appended; `reviewable-map.json` and other
attachments are kept). A second run with the same data does nothing. A SyncTeX file with
another page count than the PDF is refused. The SyncTeX file is complete only after the run,
so this is never done during the compilation. With latexmk, in `latexmkrc`:

```perl
# build with SyncTeX and attach it after every successful build
set_tex_cmds('-synctex=1 %O %S');
$success_cmd = 'npx --no-install reviewable-attach %D';
```

(`%D` is the output file. Without `set_tex_cmds` (old latexmk), add `-synctex=1` to `$pdflatex`,
`$xelatex` and `$lualatex` instead. `latexmk -synctex=1` on the command line works as well.)

## Limitations

- **Paragraph granularity** (the default, and always with pdfLaTeX/XeLaTeX): a box covers a
  whole paragraph; the map cannot tell which source line produced which output line. Use
  `granularity=line` with LuaLaTeX, or `reviewable-attach`.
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
- Line granularity: a hyphen added by hyphenation is created when the paragraph ends and is
  ignored; a line whose text was taken apart and re-boxed (e.g. `\unhbox\lastbox` tricks) loses
  its line box and is covered by its paragraph box instead.
- XeLaTeX on Linux finds fonts of the TeX installation by name only when fontconfig knows the
  TeX Live font folders (not a matter of this package; load such fonts by file name, e.g.
  `\setmainhangulfont{UnBatang}[Extension=.ttf,BoldFont=*Bold]`).
- Review comments (`comments`): a comment goes to the start of a paragraph, not to the quoted
  line. Where the body is read as a macro argument (beamer frames, footnotes, …) it goes to the
  first paragraph of the whole structure (in beamer: the first paragraph of the frame, on its
  first slide). The margin notes keep clear of each other, not of the document's own
  `\marginpar` notes or of `\reviewmark` notes. With `\nofiles` comments are only listed.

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
node latex/reviewable/test/run-tests.mjs --only article+line,reviewmark
```

For every test document and engine the runner builds the document with latexmk with and
without the package and checks: (a) clean build, convergence, no warnings caused by the
package; (b) identical page count and text positions; (c) the attachment and its schema;
(d) that a sentence quoted from an `\input` chapter lies in a box with the right file and
line range; (e) no absolute paths or user names in the map or attachments; (f) DVI mode and
an old kernel (`latexrelease` rollback) build with the package doing nothing; (g) with
`granularity=line` under LuaLaTeX, that the line box of a quoted sentence's first and last
output line is within ±1 of its source line (article, two columns, Korean, protrusion, stress),
and that no `.synctex` file appears unless the build asked for one; (h) for builds with
`-synctex=1`, that `reviewable-attach` adds `reviewable-synctex.gz` with relative paths only,
keeps the map, leaves pages and text unchanged and passes `qpdf --check` (when qpdf is
installed); (i) that `\reviewmark` draws its marks in `mode=review` and nothing in
`mode=final` (these documents are not compared with a build without the package); (k) with
`comments=` (review files and comments files; article, two columns, beamer, Korean, line
granularity), that each placed comment has its label at the start of its paragraph on that
paragraph's page, a margin note where a margin can be used and none elsewhere, that comments
without a place have no label, that margin notes do not overlap and a long one ends with an
ellipsis, that the list has every comment in order with its text (TeX special characters
included) and, with hyperref, the links both ways, that no comment text is in the map, that
nothing is drawn with `mode=final` or a missing file (one warning), and that after removing the
option the sources are unchanged and the layout is the one without the package. Variants are
named `<doc>+<variant>` (`--only article+line`). On GitHub Actions each failure is also printed
as an `::error` annotation. It needs TeX Live with latexmk and `pdfjs-dist` installed at the
repository root; (h) builds `packages/merge` when its `dist/` is missing.

`node latex/reviewable/build-zip.mjs` builds `dist/reviewable-<version>.zip` and
`dist/latest.zip`.

---

## 한국어

`reviewable.sty`는 LaTeX로 만든 PDF를 [PDF Reviewer](https://isaack.dev/pdf-reviewer/)에서
"리뷰 가능한 PDF"로 만들어 줍니다. PDF 안에 보이지 않는 원본 위치 지도를 넣어, PDF에서 긁어 온
인용문에 synctex 파일 없이도 원본 범위(`line 12 · src chapters/ch07.tex:140-147`)를 붙일 수
있게 합니다. 보이는 출력은 하나도 더하지 않고 레이아웃도 바꾸지 않습니다(`reviewable-merge --mark`로
요청해 넣은 리뷰 표식과 `comments` 옵션으로 요청해 보이게 한 리뷰 코멘트는 예외).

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
| `granularity` | `paragraph`(기본), `line` | `line`: 출력 줄마다 상자 하나와 그 줄의 원본 줄(LuaLaTeX만, 아래 참고). pdfLaTeX, XeLaTeX, beamer에서는 옵션을 받기만 하고 문단 단위로 둡니다. |
| `comments` | 파일 이름 | 이 파일의 리뷰 코멘트를 PDF에 보여 줍니다(아래 참고). |

패키지 자신의 옵션만 읽습니다. `\documentclass[final]{…}` 같은 클래스 옵션은 영향을 주지 않습니다.

#### 리뷰 표식: `\reviewmark{<id>}`

`reviewable-merge --mark`는 넣은 주석 블록마다 다음 줄에 `\reviewmark{<id>}%`를 넣습니다.
`mode=review`에서 패키지가 이것을 그립니다. 해당 텍스트 앞에 id의 끝부분(인용 해시, 예 `a1b2c3`)을
작은 위첨자로, 본문 단에서는 오른쪽 여백(`\reversemarginpar`이면 왼쪽)에 id 전체를 씁니다. 여백
노트는 float가 아니므로 한 쪽에 표식이 많아도 됩니다. 상자 안(minipage, `\parbox`, 표 칸, float),
2단 문서, beamer, 수식 안에서는 위첨자만 그립니다. 문단 사이의 표식은 다음 문단 시작(목록 항목이면
라벨 뒤)으로 미룹니다. id는 ASCII 글자만 출력합니다(다른 문자로 된 리뷰어 이름은 빠짐).
`mode=final`, DVI 모드, 오래된 커널에서는 아무것도 출력하지 않습니다. 표식은 일부러 보이게 하는
것이라 레이아웃이 바뀝니다. `reviewable-merge --remove`로 지웁니다.

#### PDF에 리뷰 코멘트 표시: `comments=<파일>`

```latex
\usepackage[comments=paper.review.md]{reviewable}   % PDF Reviewer의 리뷰 파일
\usepackage[comments=main-review.tex]{reviewable}   % 코멘트 파일(앱, reviewable-merge --comments)
```

이 옵션을 주면 빌드할 때 리뷰 코멘트가 PDF에 보입니다. 원본 `.tex`는 건드리지 않습니다. 옵션을
지우면(또는 `mode=final`) 원래 문서로 돌아갑니다.

- **입력.** `.md`로 끝나는 파일은 리뷰 파일로 읽습니다(앱이 내보내는 형식: `---` + `[Np]` 페이지
  블록, 인용 머리 줄 `line … · src <파일>:<줄>`과 펜스 안의 인용. `latex` 펜스와 내보내기 이력은
  건너뜀). 그 밖의 파일은 *코멘트 파일*로, 코멘트 하나가 한 줄입니다(UTF-8, 데스크톱 앱이나
  `reviewable-merge --comments`가 씀).

  ```latex
  \ReviewableCommentsFile{1}{<리뷰한 PDF>}{<저자 목록>}
  \ReviewableComment{<라벨>}{<파일>}{<line0>}{<line1>}{<쪽>}{<인용>}{<본문>}
  ```

  자리가 없는 코멘트는 `<파일>`, `<line0>`, `<line1>`이 빈칸이고, `<쪽>`은 리뷰한 PDF의 쪽입니다.
  `<인용>`과 `<본문>`은 일반 텍스트로, TeX 특수문자를 `\textbackslash{}`, `\{`, `\}`, `\$`, `\&`,
  `\#`, `\%`, `\_`, `\textasciicircum{}`, `\textasciitilde{}`, `\textless{}`, `\textgreater{}`,
  `\textbar{}`로 쓰고 문단 사이에 `\par`를 씁니다. 두 명령은 다른 곳에서는 아무것도 하지 않습니다.
  파일이 없으면 경고 한 줄만 내고 아무것도 하지 않습니다.
- **라벨** `R1`, `R2`, …는 리뷰 순서입니다. 쪽 오름차순, 각 쪽에서는 페이지 코멘트가 먼저, 그다음
  인용들.
- **붙는 자리.** 코멘트에는 원본 위치가 있어야 합니다. 인용 머리 줄의 `src` 필드(이 패키지로 만든
  PDF에서 인용하면 붙음)나 코멘트 파일의 파일과 줄입니다. 직전 실행에 기록된 그 파일의 문단 가운데
  줄 범위에 그 줄이 드는 첫 문단의 시작에 붙고, 그런 문단이 없으면(첫 실행, 문단 사이의 줄) 그 파일에서
  그 줄 이후에 처음 시작하는 문단에 붙습니다. TeX는 인용문을 검색하지 않습니다. 리뷰에 `src`가
  없거나 리뷰 뒤에 원본을 고쳤으면, 원본에서 인용문을 찾는 `reviewable-merge --comments`로 코멘트
  파일을 만들어 주세요. 페이지 코멘트와 위치가 없는 코멘트는 목록에만 나옵니다.
- **그리기.** 문단 시작(들여쓰기나 목록 라벨 뒤)에 작은 위첨자 라벨. 본문 단에서는 여백(오른쪽,
  `\reversemarginpar`이면 왼쪽, `twoside`이면 바깥쪽)에도 라벨과 코멘트를 아주 작은 글씨로 최대
  여덟 줄 씁니다(더 길면 줄임표로 끝남). 한 쪽의 여백 노트는 서로 겹치지 않게 쌓습니다. 위 노트와
  겹치면 아래로 내리고, 본문 영역 아래로 넘치면 다시 위로 올립니다. 상자와 float 안, 2단 문서,
  beamer, 수식 안에서는 라벨만 그립니다. 문서 끝에는 *Review comments* 목록(`\section*`, 장이 있는
  클래스에서는 `\chapter*`, beamer에서는 `allowframebreaks`인 마지막 frame)이 있습니다. 라벨마다
  원본 위치(`파일:줄`), 리뷰한 PDF의 쪽(`p. N`), 인용의 앞부분(두 줄), 코멘트 전문을 씁니다.
  hyperref가 있으면 라벨과 목록 항목이 서로 링크됩니다.
- **텍스트.** TeX 특수문자는 그대로 찍힙니다. UTF-8 텍스트는 세 엔진 모두에서 됩니다. pdfLaTeX에서
  inputenc가 모르는 글자는 빌드를 멈추는 대신 `?`로 찍힙니다(한글은 문서와 마찬가지로 kotex 같은
  패키지가 필요).
- 코멘트 텍스트는 원본 위치 지도에 기록하지 않습니다.
- 상호 참조처럼 자리와 쌓기는 직전 실행을 씁니다. latexmk가 aux 파일이 안정될 때까지(보통 2–4번)
  다시 돌리고, 리뷰 파일이 바뀌면 다시 빌드합니다.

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

#### 줄 단위 (LuaLaTeX, `granularity=line`)

LuaTeX는 글리프 노드마다 SyncTeX 태그(입력 파일)와 원본 줄을 담을 수 있습니다. `granularity=line`이면
패키지가 이것을 글리프에만 켭니다(`tex.set_synctex_mode(4)`, `.synctex` 파일은 만들지 않음. 직접
`-synctex=1`로 빌드하면 SyncTeX는 그대로 두고 단어 사이 공백의 태그를 씁니다). 문단이 줄로 나뉜 뒤
`post_linebreak_filter`가 줄마다 글리프의 원본 줄을 읽고 줄 상자에 속성(attribute)만 붙입니다(줄
내용은 바꾸지 않음). 쪽을 출력할 때 PDF 백엔드와 같은 방식으로 쪽을 훑어 표시된 줄의 위치를 얻습니다.
태그는 패키지의 파일 추적으로 파일 이름에 대응시킵니다. 지도는 `"granularity": "line"`이 되고 출력 줄마다
`para` 상자 하나를 가집니다. `x0`–`x1`은 줄 상자, `y0`–`y1`은 기준선 위아래의 높이와 깊이,
`line0`–`line1`은 그 줄 글리프의 가장 작은/큰 원본 줄입니다(한 출력 줄은 보통 원본 한두 줄).
줄 상자를 얻지 못한 문단은 문단 상자를 유지하고, 디스플레이 수식은 `math` 상자를 유지합니다.
인자로 읽힌 본문은 아래 한계와 같습니다(인자의 마지막 줄).

### 첨부 파일

| 이름 | 만드는 곳 | 형식 |
|---|---|---|
| `reviewable-map.json` | `reviewable.sty` | 원본 위치 지도(JSON, 위 스키마), UTF-8. |
| `<상대 경로>.tex` | `source=embed`인 `reviewable.sty` | 원본 파일 그대로. 이름은 메인 파일 기준 상대 경로(지도의 `sources`에 나열). |
| `reviewable-synctex.gz` | `reviewable-attach`(빌드 후) | 빌드의 SyncTeX 파일을 gzip으로 압축한 것. `Input:<태그>:<경로>` 줄은 메인 파일 폴더 기준 상대 경로로 바꾸고, 그 폴더 밖의 입력(TeX 설치본, 절대 경로)과 생성 파일(`.tex`, `.ltx`, `.latex`가 아닌 것)은 지웁니다. 그런 태그를 가리키는 기록은 입력이 없으므로 무시해야 합니다. `!<오프셋>` 바이트 오프셋 기록은 다시 계산합니다. MIME 형식 `application/gzip`. |

모든 첨부는 카탈로그의 `/Names /EmbeddedFiles` 이름 트리 항목입니다(pdf.js `getAttachments()` /
`getAttachmentContent(이름)`로 읽음, 키가 파일 이름).

#### `reviewable-attach`: PDF 안의 SyncTeX (모든 엔진)

pdfLaTeX나 XeLaTeX에서 줄 단위 위치가 필요하면(또는 SyncTeX 전체를 독자에게 주려면) npm 패키지
`reviewable-merge`의 두 번째 명령을 씁니다. SyncTeX를 켜고 빌드한 뒤 첨부합니다.

```sh
latexmk -pdf -synctex=1 main.tex
npx reviewable-attach main.pdf            # 옆의 main.synctex.gz를 읽음
```

옵션: `--synctex <파일>`(기본 `<pdf>.synctex.gz` 또는 `.synctex`), `--main <main.tex>`(그 폴더 기준으로
상대화, 기본값은 SyncTeX의 첫 입력), `--out <파일>`(기본: PDF를 그 자리에서 갱신), `-q`. PDF는 증분
갱신으로 바뀝니다(원래 바이트는 그대로 두고 새 객체를 덧붙임. `reviewable-map.json` 등 다른 첨부는
유지). 같은 데이터로 다시 실행하면 아무것도 하지 않습니다. 쪽 수가 PDF와 다른 SyncTeX 파일은
거부합니다. SyncTeX 파일은 실행이 끝나야 완성되므로 컴파일 도중에는 첨부하지 않습니다. latexmk는
`latexmkrc`에 다음을 넣습니다.

```perl
# SyncTeX를 켜고 빌드하고, 빌드가 성공할 때마다 첨부
set_tex_cmds('-synctex=1 %O %S');
$success_cmd = 'npx --no-install reviewable-attach %D';
```

(`%D`는 출력 파일입니다. `set_tex_cmds`가 없는 오래된 latexmk에서는 `$pdflatex`, `$xelatex`,
`$lualatex`에 `-synctex=1`을 넣으세요. 명령줄의 `latexmk -synctex=1`도 됩니다.)

### 한계

- **문단 단위**(기본값, pdfLaTeX/XeLaTeX는 항상): 상자가 문단 전체를 덮으므로 문단 안의 각 출력 줄이
  원본 몇 번째 줄에서 왔는지는 알 수 없습니다. LuaLaTeX의 `granularity=line`이나 `reviewable-attach`를
  쓰세요.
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
- 줄 단위: 하이픈 넣기로 생긴 하이픈은 문단이 끝날 때 만들어지므로 무시합니다. 줄을 뜯어 다시 상자에
  담는 코드(`\unhbox\lastbox` 등)를 거친 줄은 줄 상자를 잃고 문단 상자로 덮입니다.
- Linux의 XeLaTeX는 fontconfig가 TeX Live 글꼴 폴더를 알 때만 설치본의 글꼴을 이름으로 찾습니다(이
  패키지와 무관. 파일 이름으로 불러오세요. 예:
  `\setmainhangulfont{UnBatang}[Extension=.ttf,BoldFont=*Bold]`).
- 리뷰 코멘트(`comments`): 코멘트는 인용한 줄이 아니라 문단의 시작에 붙습니다. 본문을 매크로 인자로
  읽는 곳(beamer frame, 각주 등)에서는 그 구조 전체의 첫 문단에 붙습니다(beamer는 frame의 첫 문단,
  첫 슬라이드). 여백 노트는 서로는 피하지만 문서 자체의 `\marginpar`나 `\reviewmark` 노트는 피하지
  않습니다. `\nofiles`이면 코멘트는 목록에만 나옵니다.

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
커널(`latexrelease` 되돌리기)에서 패키지가 아무것도 하지 않고 빌드됨, (g) LuaLaTeX에서
`granularity=line`이면 인용한 문장의 첫/끝 출력 줄 상자가 원본 줄 ±1 안에 있음(article, 2단, 한글,
돌출, stress 문서), 빌드가 요청하지 않으면 `.synctex` 파일이 생기지 않음, (h) `-synctex=1`로 빌드한
경우 `reviewable-attach`가 상대 경로만 담은 `reviewable-synctex.gz`를 첨부하고, 지도를 유지하며, 쪽과
텍스트가 그대로이고 `qpdf --check`를 통과함(qpdf가 있을 때), (i) `\reviewmark`가 `mode=review`에서
그려지고 `mode=final`에서는 아무것도 없음(이 문서들은 패키지 없는 빌드와 비교하지 않음), (k)
`comments=`(리뷰 파일과 코멘트 파일. article, 2단, beamer, 한글, 줄 단위)에서 자리가 있는 코멘트의
라벨이 그 문단의 쪽, 문단 시작에 있고 여백을 쓸 수 있는 곳에서만 여백 노트가 있음, 자리가 없는
코멘트는 라벨이 없음, 여백 노트가 겹치지 않고 긴 노트는 줄임표로 끝남, 목록에 모든 코멘트가 순서대로
본문(TeX 특수문자 포함)과 함께 있고 hyperref가 있으면 양쪽 링크가 있음, 코멘트 텍스트가 지도에 없음,
`mode=final`이나 없는 파일(경고 한 줄)에서는 아무것도 그리지 않음, 옵션을 지운 뒤 원본이 그대로이고
레이아웃이 패키지 없는 빌드와 같음. 변형은
`<문서>+<변형>`으로 부릅니다(`--only article+line`). GitHub Actions에서는 실패마다 `::error` 주석도
출력합니다. latexmk가 있는 TeX Live와 저장소 루트의 `pdfjs-dist`가 필요하고, (h)는 `packages/merge`의
`dist/`가 없으면 빌드합니다.

`node latex/reviewable/build-zip.mjs`는 `dist/reviewable-<버전>.zip`과 `dist/latest.zip`을 만듭니다.

라이선스: MIT.
