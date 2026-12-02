// Chosen sentences per fixture for the quote snapshots (§11). `text` is matched against the page's
// text items ignoring whitespace (helpers/pdf.ts findSelection), which simulates a text-layer selection.
export interface FixtureQuote {
  file: string;
  page: number;
  text: string;
}

export const FIXTURE_QUOTES: FixtureQuote[] = [
  // fixtures/README.md quote targets
  { file: "ko-xelatex.pdf", page: 1, text: "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다." },
  { file: "ko-xelatex.pdf", page: 1, text: "본 보고서는 한국어와 영어가 섞인 문장을 포함하여 글자 위치 추출을 점검한다." },
  {
    file: "ko-xelatex.pdf",
    page: 1,
    text: "따라서 우리는 Successive Approximation Register 구조를 선택하였고, 기준 전압은 1.2 V로 고정하였다.",
  },
  { file: "ko-xelatex.pdf", page: 1, text: "측정 결과는 모든 코너 조건에서 사양을 만족하였다." },
  { file: "ko-xelatex.pdf", page: 1, text: "각주 예시: 이 각주는 첫 번째 쪽 아래에 있으며 kT/C 잡음을 간단히 설명한다." },
  { file: "ko-xelatex.pdf", page: 2, text: "양자화 잡음의 전력은 해상도에 따라 줄어들며" },
  { file: "ko-xelatex.pdf", page: 2, text: "나이퀴스트 대역은 fs/2 이다." },
  { file: "ko-xelatex.pdf", page: 2, text: "한 단계의 … 에 비례한다." },
  { file: "ko-xelatex.pdf", page: 2, text: "SNR = 6.02 N + 1.76 [dB]" },
  { file: "ko-xelatex.pdf", page: 3, text: "전력 (µW) 42.1 55.3 36.8" },
  { file: "ko-xelatex.pdf", page: 3, text: "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다." },
  { file: "ko-xelatex.pdf", page: 4, text: "비교기 Comparator" },
  { file: "ko-xelatex.pdf", page: 4, text: "그림 1: 블록 다이어그램 (Block diagram)" },
  { file: "ko-xelatex.pdf", page: 4, text: "위 구조는 면적이 작아 다중 채널 배열에 적합하다." },

  { file: "ko-xelatex-rev.pdf", page: 1, text: "측정 결과는 모든 코너 조건에서 사양을 만족하였다." },
  { file: "ko-xelatex-rev.pdf", page: 2, text: "양자화 잡음의 전력은 해상도에 따라 줄어들며" },
  { file: "ko-xelatex-rev.pdf", page: 5, text: "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다." },

  {
    file: "en-twocol.pdf",
    page: 1,
    text: "We present a fixture paper that exercises the layout features a PDF reviewer must handle",
  },
  {
    file: "en-twocol.pdf",
    page: 1,
    text: "we characterize an approx-imation of the residual offset and describe a calibration procedure that is straightforward to implement in digital logic.",
  },
  { file: "en-twocol.pdf", page: 1, text: "A fluent and efficient work-flow requires that every identifier" },
  {
    file: "en-twocol.pdf",
    page: 1,
    text: "Offset reduction by a factor of two therefore requires four times the area, which is rarely acceptable in a low-power design.",
  },
  {
    file: "en-twocol.pdf",
    page: 1,
    text: "This footnote explains that the offset is measured at room temperature with the reference disconnected.",
  },
  {
    file: "en-twocol.pdf",
    page: 2,
    text: "Figure 1: Residual offset error versus correc-tion code. The error decreases monotonically until the quantization floor is reached.",
  },
  {
    file: "en-twocol.pdf",
    page: 3,
    text: "tentionally verbose so that a selection can span two lines inside the narrow right-hand column",
  },
  // Selections across a paragraph end / a heading: soft wraps join, the real breaks stay (§4.5 step 3).
  { file: "en-twocol.pdf", page: 1, text: "Background trimming, in contrast … Several authors have also" },
  { file: "en-twocol.pdf", page: 1, text: "the printed document. … The residual offset after calibration depends" },
  { file: "slides-169.pdf", page: 2, text: "Why slide decks are different … Selecting text inside bullet lists" },

  { file: "slides-169.pdf", page: 1, text: "Reviewing Slides with a PDF Reviewer" },
  { file: "slides-169.pdf", page: 2, text: "Selecting text inside bullet lists" },
  { file: "slides-169.pdf", page: 3, text: "Residual offset below 2.1 mV on every chip" },
  { file: "slides-169.pdf", page: 3, text: "Fluent, efficient, and fine-grained control of the loop" },
  { file: "slides-169.pdf", page: 4, text: "Needs an external reference" },
  { file: "slides-169.pdf", page: 4, text: "Adapts to temperature and aging" },
  { file: "slides-169.pdf", page: 5, text: "12.3 dB gain" },
  { file: "slides-169.pdf", page: 5, text: "amplitude (mV)" },
  { file: "slides-169.pdf", page: 6, text: "Thank you for reading this fixture deck" },
];
