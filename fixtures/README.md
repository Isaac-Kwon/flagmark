# Test fixtures

Fixed PDFs used by unit, integration and e2e tests (spec §11). The PDFs are **committed**; rebuilding is optional.

Rebuild everything: `bash fixtures/build.sh` (needs TeX Live with `xelatex`, `pdflatex`, `pdftoppm`; sets `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1`, and rebuilds were verified byte-identical). Sources are in `fixtures/src/`.

Quote targets below are the text as **extracted** from the PDF (pdf.js / pdftotext), by physical page (1-based). Line numbers depend on the app's line algorithm (`lineAlgo`), so they are not listed; tests should locate the text by search. "Spans lines" means the phrase wraps across a visual line break.

| File | Pages | Engine | Fonts |
|---|---|---|---|
| `ko-xelatex.pdf` | 5 (A4) | XeLaTeX + kotex | UnBatang (+Bold), UnDinaru declared (sans, unused), Latin Modern; all embedded |
| `ko-xelatex-rev.pdf` | 5 (A4) | XeLaTeX + kotex | same |
| `en-twocol.pdf` | 3 (A4, two-column) | pdfLaTeX (article, `twocolumn`) | Latin Modern Type 1, embedded |
| `slides-169.pdf` | 6 (453.5 x 255.1 pt, 16:9) | pdfLaTeX + beamer | Latin Modern Sans / Roman, embedded |
| `link.pdf` | 1 (A4) | pdfLaTeX + hyperref | Computer Modern (default); one external link annotation |
| `scan-notext.pdf` | 3 (A4) | pdfLaTeX wrapping 110 dpi grayscale PNGs (rasterized from `src/scan-src.tex` by `pdftoppm`) | none; zero text items (verified with pdf.js `getTextContent`) |
| `long-60p.pdf` | 60 (A4) | pdfLaTeX (article, `lipsum`, `pgffor`) | Computer Modern, embedded; ~125 KB |
| `en-lineno.pdf` | 4 (A4) | pdfLaTeX (article, `lineno`) | Latin Modern Type 1, embedded |

## ko-xelatex.pdf

Purpose: Korean text with CJK/Latin mix, footnote, display equation, inline math (superscript, fraction), table, tikz figure box. Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 xelatex ko-xelatex.tex` (twice). Fonts are TeX Live's `unfonts-core`, so Linux CI can rebuild.

Page layout: 1 intro + footnote, 2 equation/inline math, 3 table, 4 figure box, 5 conclusion.

Quote targets:
1. p1: `이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.` (CJK + Latin mix, single line)
2. p1 (spans lines): `본 보고서는 한국어와 영어가 섞인 문장을 포함하여 글자 위치 추출을 점검한다.` (wraps after `문장`)
3. p1 (CJK/Latin, spans lines): `따라서 우리는 Successive Approximation Register 구조를 선택하였고, 기준 전압은 1.2 V로 고정하였다.`
4. p1 (inside the footnote): `각주 예시: 이 각주는 첫 번째 쪽 아래에 있으며 kT/C 잡음을 간단히 설명한다.`
5. p2 (inline math / fraction + superscript): `한 단계의 변환 시간은 T = 1/fs 이며 전체 전력은 P ∝ Vdd2 에 비례한다.` (the fraction and superscripts extract as separate runs; select `나이퀴스트 대역은 fs/2 이다.` for a stable simpler target)
6. p2 (display equation): `SNR = 6.02 N + 1.76 [dB]`
7. p3 (table row): `전력 (µW) 42.1 55.3 36.8`; also the sentence `온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.` (moved in rev)
8. p4 (figure text): `비교기 Comparator` and `그림 1: 블록 다이어그램 (Block diagram)`; sentence `위 구조는 면적이 작아 다중 채널 배열에 적합하다.` (deleted in rev)

## ko-xelatex-rev.pdf (revised edition for rematch tests, §4.8)

Same source as `ko-xelatex` with exactly these edits (`src/ko-xelatex-rev.tex`), five pages in both editions:

| # | Change | Sentence | Original | Revised |
|---|---|---|---|---|
| 1 | moved, same page, different line | `측정 결과는 모든 코너 조건에서 사양을 만족하였다.` | p1, 3rd visual line of the paragraph (right after the footnote sentence) | p1, last paragraph line (end of the paragraph, after `결과를 정리한다.`) |
| 2 | moved to another page | `온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.` | p3, after the table | p5, second sentence of the conclusion (after `정리하면, 제안한 구조는 낮은 전력으로 목표 해상도를 달성하였다.`) |
| 3 | deleted | `위 구조는 면적이 작아 다중 채널 배열에 적합하다.` | p4, last sentence | removed |
| 4 | inserted paragraph at top of p2 (shifts every p2 line down by 3) | `개정판 안내: 이 문단은 개정판에서 새로 삽입되었으며 ...` | n/a | p2, above the `2 이론적 배경` heading |

All other sentences are unchanged; the section headings, footnote, equation, table and figure are identical. Because of the inserted paragraph, p2 line numbers shift by 3 for every unchanged p2 sentence (e.g. `양자화 잡음의 전력은 ...`), and p5 line numbers shift by 1-2 lines after the inserted sentence.

## en-twocol.pdf

Purpose: two-column layout, abstract, hyphenation, fi/fl ligatures, equation, figure caption, header/footer page numbers, footnote. Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 pdflatex en-twocol.tex` (twice). Header text: `Fixture: Two-Column Paper` / `Low-Power Converters`, footer `Page N`.

Quote targets:
1. p1 abstract (full width, spans lines): `We present a fixture paper that exercises the layout features a PDF reviewer must handle`
2. p1 left column (hyphenated across a line break, `approx-`/`imation`): `we characterize an approximation of the residual offset and describe a calibration procedure that is straightforward to implement in digital logic.`
3. p1 left column (ligatures, `fl` and `fi`; also a `work-`/`flow` line break): `A fluent and efficient workflow requires that every identifier`
4. p1 right column (selection must stay in the right column): `Offset reduction by a factor of two therefore requires four times the area, which is rarely acceptable in a low-power design.`
5. p1 footnote: `This footnote explains that the offset is measured at room temperature with the reference disconnected.`
6. p1 display equation (1): `Vos = AV / sqrt(WL)` (extracted as separate runs)
7. p2 figure caption (spans lines, left column): `Figure 1: Residual offset error versus correction code. The error decreases monotonically until the quantization floor is reached.`
8. p3 (top of page, left column, spans lines): `tentionally verbose so that a selection can span two lines inside the narrow right-hand column` (continuation of a paragraph split across the page break, `in-`/`tentionally`)

## slides-169.pdf

Purpose: 16:9 page size, bullets, two-column frame, big text, rotated small label, slide-number footer (`N/6`). Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 pdflatex slides-169.tex` (twice).

Slides: 1 title, 2 Agenda, 3 Bullets and Nesting, 4 Two Columns, 5 Large Text and Axis Label, 6 Summary.

Quote targets:
1. p1: `Reviewing Slides with a PDF Reviewer`
2. p2: `Selecting text inside bullet lists`
3. p3: `Residual offset below 2.1 mV on every chip` (nested bullet)
4. p3: `Fluent, efficient, and fine-grained control of the loop` (ligature `fl`/`fi`)
5. p4 (left column): `Needs an external reference`; (right column): `Adapts to temperature and aging`
6. p5 (large text): `12.3 dB gain`
7. p5 (rotated 90 degrees): `amplitude (mV)`
8. p6: `Thank you for reading this fixture deck`

## link.pdf

Purpose: C1 item 10 (clicking an external link must not navigate the app window). One page, a `\href` link to `https://example.invalid/pdf-reviewer-link-test` (never resolves; e2e routes it). Source `src/link.tex`. Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 pdflatex link.tex` (twice).

## scan-notext.pdf

Purpose: image-only PDF (OCR-less path, area selection `area x0,y0,x1,y1`). Build: `build.sh` rasterizes `src/scan-src.tex` with `pdftoppm -r 110 -gray -png` and wraps the PNGs with `src/scan-notext.tex`. No text layer, no quote targets. Page contents (visible only as pixels): p1 `Scanned Memo No. 7`, p2 `Scanned Memo No. 8` with an equation, p3 `Scanned Memo No. 9`.

## reviews/

Sample review files in the §4.1 format (LF, UTF-8, no BOM):

- `reviews/ko-xelatex.review.md`: well-formed export for `ko-xelatex.pdf` (sha256 prefix `b9894c45`), two authors, three page blocks (p1 with two quotes incl. one footnote quote; p2 with a page comment and one quote; p4 with a page comment only) and an Export history. Line numbers in the quotes are illustrative; they were not generated by the app's line algorithm.
- `reviews/messy-handedited.review.md`: hand-edited and deliberately malformed: out-of-order page blocks (`[3p]`, `[1p]`, `[9p]`, `[1p]`, `[2p]`, ...), a duplicate `[1p]` block (to be concatenated in order), `[9p]` beyond the page count (5) that must be kept as out-of-range, a header with extra free text, a `---`/`[4p]` pair inside a code fence (not a boundary), and no Export history (file ends with the last `---` line + LF).

## long-60p.pdf

Purpose: memory / scrolling test on mobile (spec 11 C3 item 17, `e2e/c3-mobile.spec.ts`). Sixty pages, each with the heading `Long fixture, page N`, the marker sentence `Marker sentence for page N: the quick brown fox jumps over the lazy dog.`, two lorem-ipsum paragraphs and a black rule. Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 pdflatex long-60p.tex` (`src/long-60p.tex`; needs the `lipsum` and `pgffor` packages of TeX Live).

## en-lineno.pdf

Purpose: printed line numbers (LaTeX `lineno`) for the email version (`packages/core/test/email.test.ts`, `e2e/email.spec.ts`). Build: `SOURCE_DATE_EPOCH=0 FORCE_SOURCE_DATE=1 pdflatex en-lineno.tex` (twice; `src/en-lineno.tex`).

Page layout and targets (printed line numbers as typeset):
1. p1, one column, every line numbered: `Alpha target sentence` (l. 2); `fixed at exactly one point two` / `volts for every measurement` spans ll. 9–10.
2. p2, `\modulolinenumbers[5]` (only 20, 25, 30, … printed): `Gamma target sentence` (l. 25, printed); `number 22 keeps the paragraph` (l. 28, not printed).
3. p3, two columns, numbers left of each column (one strip in the gutter): `Delta target sentence` (l. 70, left), `Epsilon target sentence` (l. 123, right). The centred page number falls into the gutter strip.
4. p4, two columns, `\switchlinenumbers` (outer margins): `Zeta target sentence` (l. 152, left), `Eta target sentence` (l. 206, right).

## Notes

- Aux/log files are not committed; `build.sh` works in a temp dir and only copies the final PDFs.
- `ko-xelatex.pdf`'s PDF text extraction via `pdftotext` needs `-enc UTF-8` on Windows consoles.

## synctex/ (user-supplied SyncTeX, spec 10.1)

A small pdfLaTeX project for the app's optional `.synctex.gz` support. Rebuild: `bash fixtures/synctex/build.sh` (TeX Live `pdflatex`, `gzip`, `sed`; deterministic, verified byte-identical on rebuild).

- `src/main.tex` (title, closing section) with `\input{ch/intro}` (`src/ch/intro.tex`, one sentence per source line). 2 pages (A4).
- `main.pdf` + `main.synctex.gz`: the matching build (`pdflatex -synctex=1`, twice).
- `main-mismatch.synctex.gz`: a modified build of the same project (top margin 2 mm larger, same page count, every baseline shifted by about 5.7 pt); the app must ignore it.
- Absolute paths inside both synctex files are rewritten by `build.sh` (`<build dir>/` -> `/home/author/project/`, the TeX Live root -> `/usr/local/texlive/2025/`), so no build-machine path or user name is committed. `Input:1` is `/home/author/project/./main.tex`, so `src` paths are `main.tex` and `ch/intro.tex`.
- Quote targets: p1 `The calibration loop settles within forty clock cycles at every corner.` (`ch/intro.tex` line 7, spans two PDF lines); p2 `The closing section lives in the main file again.` (`main.tex` line 17).
