# reviewable-merge

English | [한국어](#reviewable-merge-한국어)

Merge the comments of a PDF Reviewer review file (`*.review.md`) into the LaTeX sources of the document, as comment
blocks directly above the line each quote comes from. The blocks are plain `%` comments, so the PDF does not change.
`--remove` deletes them again and restores the files byte for byte.

```
npx reviewable-merge review.md --main paper/main.tex [--dry-run] [--force] [--mark]
npx reviewable-merge review.md --main paper/main.tex --comments paper/main-review.tex [--dry-run]
npx reviewable-merge --remove [--id <id>...] --main paper/main.tex [--dry-run] [--force]
```

| Option | Meaning |
| --- | --- |
| `--main <file>` | Required. Only files reachable from it through `\input`, `\include`, `\subfile` (and `\import`, `\subimport`) are searched and written. Backups, other language editions and old versions in the same folder are never touched. Commented-out includes are ignored. |
| `--dry-run` | Print a unified diff and the report; write nothing. |
| `--force` | Inside a git repository the working tree must be clean; `--force` skips that check. Outside git, a `<file>.bak` is written for every changed file. |
| `--mark` | After each inserted block also add a line `\reviewmark{<id>}%`, a visible mark drawn by `reviewable.sty` (superscript + margin note). Needs `\usepackage{reviewable}` in the main file (otherwise a warning and no marks), and is only added where the environment stack allows it: the document body and `itemize`/`enumerate`/`description`, not inside braces (command arguments) or math. Elsewhere the comment block is inserted without a mark; the report says why (`[no mark: inside figure]`). |
| `--remove` | Delete the review blocks (marker lines and the lines between them). `--id <id>` (repeatable) limits it to some blocks. |
| `--comments <file>` | Do not change the sources. Find each comment's position the same way and write a **comments file** instead, which `reviewable.sty` shows in the PDF with `\usepackage[comments=<file>]{reviewable}` (labels and margin notes at the commented paragraphs, a list at the end). Unplaced comments are only listed. Remove the option (or the file) and the document is as before. Not combinable with `--mark` or `--remove`. |

Needs Node 20+. After a merge inside git the tree is dirty, so a following `--remove` needs `--force` (or a commit).

## Block format

```latex
% >>> review 홍길동-p3-l12-a1b2c3 2026-12-03
% > the quoted text
% > (one line per quote line)
% Your comment, one `% ` line per line.
% <<< review 홍길동-p3-l12-a1b2c3
```

* The id is `<slug of the first name in the export history>-p<page>-l<first line>-<first 6 hex of SHA-256 of the quote text>`
  (`anon` without history). The date is the date of the last history entry (omitted without history).
* Inside `verbatim`, `lstlisting`, `minted` (and similar) environments the block goes right before `\begin{...}`.
* Only whole lines are inserted. The file's line endings (LF/CRLF) and BOM are kept. Files that are not valid UTF-8
  are never written; their comments are reported as unplaced.
* Running again: same id and same content is skipped; same id with different content replaces that block only.
  (If the PDF-side line moved, the id changes: merge again, then `--remove --id <old id>`.)
* With `--mark` the block is followed by `\reviewmark{<id>}%` (same id). That line belongs to the block: `--remove`
  deletes it too, so merge then remove is still byte-identical.

## How a comment finds its line

1. `src <file>:<line>` in the quote head: if the quote matches within +-15 lines of it, it is placed there.
2. Otherwise the whole source graph is searched. A comment is placed when some substring of the normalized quote of at
   least 12 characters occurs exactly once in the sources (the longest such substring is used).
3. If several places remain, the placed neighbouring comments (by page and line) narrow them by document order.
4. Otherwise the comment is reported as **unplaced** with its candidate locations. Page comments (no quote) are always unplaced.

The report (plain text, for humans and LLMs) lists placed / replaced / skipped / unplaced counts and every unplaced
comment with the reason, the quote and candidates such as `chapters/ch1.tex:13`.

## Normalization table (fixed)

Applied before matching; implemented in `src/normalize.ts`.

| Rule | TeX source | PDF quote |
| --- | --- | --- |
| whitespace and newlines collapse to one space | yes | yes |
| LaTeX comments (unescaped `%`) removed, like TeX (also the line break and next indent) | yes | - |
| `\emph \textbf \textit \texttt \textsc \underline ...{x}` become `x`; other control words and braces dropped; arguments of `\label`, `\begin{..}`, `\includegraphics`, `\vspace` and similar dropped | yes | - |
| `~` becomes a space; `\\` becomes a space; `\-` removed | yes | - |
| `--` becomes an en dash, `---` an em dash | yes | - |
| two backticks and two apostrophes become curly double quotes | yes | - |
| `\%` `\&` `\_` `\#` `\$` `\{` `\}` become the literal character; accents such as `\'e` are composed | yes | - |
| ligatures (fi fl ff ffi ffl) decomposed; curly single quotes become `'`; soft hyphen removed; NFC | yes | yes |
| hyphen at a line end joined (`approx-` + `imation` becomes `approximation`); if that finds nothing, tried again keeping the hyphen | - | yes |
| spaces between two Hangul/Han/Kana characters dropped (a PDF line break inside a Korean word) | yes | yes |
| math (`$..$`, `\(..\)`, `\[..\]`, equation-like environments) and `\ref \eqref \pageref \cite...` become a wildcard | yes | - |
| numbers (`3`, `1, 2`, `3-5`) and `[wildcard]` become a wildcard, so a rendered `[3]` or `2` matches `\cite{..}` or `\ref{..}` | yes | yes |
| verbatim-like environments: content kept literally; the `comment` environment is dropped | yes | - |

## Notes for LLMs processing a review `.md`

* The quote text is the primary key. `line` is a hint for the line inside that PDF page, `src` a hint for the source location.
* If the `sha256` in the header differs from the current PDF, the sources may have changed; locate by quote text.

## reviewable-attach: SyncTeX inside the PDF

The package has a second command. After a build with SyncTeX it embeds the SyncTeX file in the PDF as the attachment
`reviewable-synctex.gz` (catalog `/Names /EmbeddedFiles`, next to reviewable.sty's `reviewable-map.json`), so that
PDF Reviewer can cite source lines for pdfLaTeX and XeLaTeX documents too:

```
latexmk -pdf -synctex=1 main.tex
npx reviewable-attach main.pdf [--synctex main.synctex.gz] [--main main.tex] [--out other.pdf] [-q]
```

* Paths in the SyncTeX file are made relative to the main file's folder; inputs outside it (TeX installation, absolute
  paths) and generated files (anything but `.tex`, `.ltx`, `.latex`) are removed, so no absolute paths or user names
  leave the machine. Byte-offset records are recomputed; the result is gzip-compressed.
* The PDF is updated incrementally (original bytes kept, objects appended; classic xref tables, xref streams and object
  streams are handled; encrypted PDFs are refused). Existing attachments are kept; running again with the same data
  changes nothing. A SyncTeX file whose page count differs from the PDF is refused.
* Run it after the compilation, never inside it. latexmkrc:

  ```perl
  set_tex_cmds('-synctex=1 %O %S');
  $success_cmd = 'npx --no-install reviewable-attach %D';
  ```

## Library

`planMerge(review, files, { main })` returns `{ edits, report }` and `planRemove(files, ids?, { main })` returns
`{ edits, report }`; both are pure functions over an in-memory file set (`Map<path, { text, writable? }>`); `planMerge` takes
`mark: true` for marks. `relativizeSynctex(text, opts)`, `embedFile(pdf, name, data, opts)` (incremental update) and
`attachSynctex(pdf, synctex, opts)` are the pure parts of reviewable-attach. The CLI adds
reading, writing, git and `.bak` handling. The package bundles `@pdf-reviewer/core`: `npm run build -w packages/merge`
runs rolldown and writes `dist/` (`prepublishOnly` runs it).

License: MIT.

---

# reviewable-merge (한국어)

[English](#reviewable-merge) | 한국어

PDF Reviewer의 리뷰 파일(`*.review.md`)에 있는 코멘트를 LaTeX 원본에 병합한다. 각 인용이 나온 줄 **바로 위**에 `%` 주석
블록으로 넣으므로 PDF 출력은 바뀌지 않는다. `--remove`는 블록을 지우고 파일을 바이트 단위로 원래대로 되돌린다.

```
npx reviewable-merge review.md --main paper/main.tex [--dry-run] [--force] [--mark]
npx reviewable-merge review.md --main paper/main.tex --comments paper/main-review.tex [--dry-run]
npx reviewable-merge --remove [--id <id>...] --main paper/main.tex [--dry-run] [--force]
```

| 옵션 | 의미 |
| --- | --- |
| `--main <파일>` | 필수. 이 파일에서 `\input`, `\include`, `\subfile`(`\import`, `\subimport` 포함)로 닿는 파일만 검색하고 쓴다. 같은 폴더의 백업, 다른 언어판, 이전 판은 건드리지 않는다. 주석 처리된 include는 무시한다. |
| `--dry-run` | unified diff와 보고만 출력하고 아무것도 쓰지 않는다. |
| `--force` | git 저장소 안에서는 작업 트리가 깨끗해야 한다. `--force`는 이 검사를 건너뛴다. git이 아니면 바뀐 파일마다 `<파일>.bak`을 만든다. |
| `--mark` | 넣은 블록마다 다음 줄에 `\reviewmark{<id>}%`도 넣는다. `reviewable.sty`가 그리는 보이는 표식(위첨자 + 여백 노트)이다. 메인 파일이 `\usepackage{reviewable}`을 하지 않으면 경고하고 넣지 않는다. 환경 스택이 허용 목록(document 본문, `itemize`/`enumerate`/`description`)이고 중괄호(명령 인자)나 수식 안이 아닐 때만 넣고, 아니면 주석 블록만 넣으며 보고에 이유를 적는다(`[no mark: inside figure]`). |
| `--remove` | 리뷰 블록(표식 줄과 그 사이 줄)을 삭제한다. `--id <id>`(여러 번 가능)로 일부만 지운다. |
| `--comments <파일>` | 원본을 바꾸지 않는다. 같은 방법으로 코멘트 위치를 찾아 **코멘트 파일**만 쓴다. `reviewable.sty`가 `\usepackage[comments=<파일>]{reviewable}`로 이것을 PDF에 보여 준다(코멘트한 문단에 라벨과 여백 노트, 끝에 목록). 위치를 못 찾은 코멘트는 목록에만 나온다. 옵션(또는 파일)을 지우면 문서가 원래대로다. `--mark`, `--remove`와 함께 쓸 수 없다. |

Node 20 이상. git 안에서 병합하면 작업 트리가 더러워지므로 이어서 `--remove`를 하려면 `--force`(또는 커밋)가 필요하다.

## 블록 형식

위 영어 절의 블록 형식과 같다.

* id = `<내보내기 이력 첫 이름의 slug>-p<쪽>-l<시작 줄>-<인용 텍스트 SHA-256 앞 6자>`(이력이 없으면 `anon`). 날짜는 이력 마지막 항목의 날짜(이력이 없으면 생략).
* `verbatim`, `lstlisting`, `minted` 계열 환경 안이면 `\begin{...}` 바로 위로 옮긴다.
* 줄 단위로만 삽입하고 개행(LF/CRLF)과 BOM을 보존한다. 유효한 UTF-8이 아닌 파일에는 쓰지 않고 해당 코멘트를 미배치로 보고한다.
* 재실행: id와 내용이 같으면 건너뛰고, id가 같고 내용이 다르면 그 블록만 교체한다. (PDF 쪽 줄이 바뀌면 id가 바뀐다. 다시 병합한 뒤 `--remove --id <이전 id>`로 지운다.)
* `--mark`면 블록 다음 줄에 같은 id의 `\reviewmark{<id>}%`가 온다. 이 줄은 블록의 일부라서 `--remove`가 함께 지우고, 병합 → 제거 후에도 바이트 단위로 같다.

## 위치 결정

1. 인용 머리 줄의 `src <파일>:<줄>`: 그 줄 +-15줄 안에서 인용이 일치하면 거기에 배치.
2. 아니면 소스 그래프 전체를 검색. 정규화한 인용의 부분 문자열 중 길이 12자 이상인 것이 **정확히 한 곳**에만 나타나면 그 위치(가장 긴 것 사용).
3. 후보가 여럿이면 앞뒤 코멘트(쪽, 줄 순)의 배치 위치로 문서 순서를 이용해 좁힌다.
4. 그래도 안 되면 후보 위치와 함께 **미배치**로 보고. 페이지 코멘트(인용 없음)는 항상 미배치.

보고는 사람과 LLM이 읽는 일반 텍스트이며 배치/교체/건너뜀/미배치 수와 미배치 코멘트의 이유, 인용, 후보 위치를 담는다.

## 정규화 표

영어 절의 표와 같다(`src/normalize.ts`에 구현). 요약: 공백 축약, LaTeX 주석 제거, `\emph{x}` 등은 `x`로, `~`는 공백, `--`/`---`는 –/—,
백틱 두 개와 작은따옴표 두 개는 “ ”, `\%` 등은 문자 그대로, 합자 분해, NFC, 줄 끝 하이픈 결합, 한글/한자/가나 사이 공백 무시,
수식과 `\ref`/`\cite`와 숫자는 와일드카드.

## 리뷰 `.md`를 처리하는 LLM을 위한 참고

* 인용 텍스트가 1차 기준이다. `line`은 그 PDF 쪽 안의 위치 힌트, `src`는 원본 위치 힌트다.
* 헤더의 `sha256`이 현재 PDF와 다르면 원본이 바뀌었을 수 있으니 인용문으로 찾는다.

## reviewable-attach: PDF 안의 SyncTeX

두 번째 명령이다. SyncTeX를 켜고 빌드한 뒤, SyncTeX 파일을 PDF에 첨부 파일 `reviewable-synctex.gz`(카탈로그
`/Names /EmbeddedFiles`, reviewable.sty의 `reviewable-map.json` 옆)로 넣는다. pdfLaTeX, XeLaTeX 문서에서도 PDF Reviewer가
원본 줄을 인용할 수 있게 된다.

```
latexmk -pdf -synctex=1 main.tex
npx reviewable-attach main.pdf [--synctex main.synctex.gz] [--main main.tex] [--out other.pdf] [-q]
```

* SyncTeX 안의 경로를 메인 파일 폴더 기준 상대 경로로 바꾸고, 그 밖의 입력(TeX 설치본, 절대 경로)과 생성 파일(`.tex`,
  `.ltx`, `.latex`가 아닌 것)은 지운다. 절대 경로나 사용자 이름이 밖으로 나가지 않는다. 바이트 오프셋 기록을 다시 계산하고
  gzip으로 압축한다.
* PDF는 증분 갱신한다(원래 바이트 유지, 객체 덧붙임. 고전 xref 표, xref 스트림, 객체 스트림 지원, 암호화된 PDF는 거부).
  기존 첨부는 유지하고, 같은 데이터로 다시 실행하면 바뀌지 않는다. 쪽 수가 PDF와 다른 SyncTeX 파일은 거부한다.
* 컴파일 도중이 아니라 끝난 뒤에 실행한다. latexmkrc 예는 영어 절과 같다.

라이선스: MIT.
