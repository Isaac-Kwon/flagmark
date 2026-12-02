# PDF Reviewer

[English](README.md) · 한국어

PDF Reviewer는 브라우저에서 PDF를 검토하는 도구입니다. 왼쪽에 PDF, 오른쪽에 페이지별 Markdown 메모를 두고, PDF에서 텍스트를 드래그해 선택하면 줄 번호와 함께 메모에 인용으로 들어갑니다. 완성된 결과는 사람도 LLM도 그대로 읽을 수 있는 Markdown 파일 하나입니다.

- **온라인 앱:** https://isaack.dev/pdf-reviewer/ (https://isaac-kwon.github.io/pdf-reviewer/ 에서도 열 수 있습니다)
- **개인정보:** 계정도, 앱 서버도 없습니다. PDF와 메모는 사용자의 기기 밖으로 나가지 않습니다. 선택 기능인 AI를 쓰면, 고른 텍스트만 이 기기에서 사용자가 설정한 AI 제공자에게 직접 전송됩니다.
- **이슈:** https://github.com/Isaac-Kwon/pdf-reviewer/issues
- **라이선스:** MIT

## 기능

- 왼쪽 PDF 창: PDF 보기, 텍스트 선택, 페이지 이동.
- 오른쪽 Notes 창: 페이지마다 하나씩 있는 Markdown 메모 편집기.
- PDF 텍스트를 드래그해 선택하고 **Quote**를 누르면 `line N`과 선택한 텍스트가 현재 페이지 메모에 들어갑니다.
- 전체 결과를 `.md` 파일 하나로 내보냅니다. **복사**(LLM 채팅에 바로 붙여 넣기) 또는 **저장**.
- **파일 ▸ 이메일용 출력…** 은 같은 리뷰를 저자에게 보내는 이메일용 일반 텍스트로 만듭니다: `1. p. 3, ll. 12–14: "인용"` 다음 줄에 코멘트. PDF가 LaTeX `lineno`로 조판되어 여백에 줄 번호가 인쇄돼 있으면 그 번호를 쓰고, 없으면 인용만으로 위치를 나타냅니다. 이 복사는 내보내기로 치지 않습니다(이력 없음). 형식은 직접 정합니다: 프리셋을 고르거나, 쪽·줄 번호·인용·코멘트 같은 블록을 끌어다 놓아 만들거나(블록마다 앞뒤 글자 지정), `{n}. p. {page}, {lines}: "{quote}"` 같은 템플릿으로 씁니다. 인사말과 맺음말도 넣을 수 있습니다. 경우마다 템플릿이 따로 있습니다: 인용 + 인쇄된 줄 번호, 줄 번호 없는 인용, 글자 없는 표시 영역, 페이지 코멘트. 형식은 JSON으로 내보내고 가져올 수 있습니다.
- 같은 PDF를 나중에 다시 열면 메모가 복원됩니다. 메모는 PDF의 SHA-256 해시를 기준으로 저장됩니다.

위치 정보는 페이지 번호, 줄 번호, 인용 텍스트뿐입니다. 절 이름이나 캡션을 추측하지 않습니다.

## 빠른 시작

1. 앱을 열고 PDF를 선택하거나 끌어다 놓습니다.
2. 의견을 달 텍스트를 드래그해 선택한 뒤 **Quote**를 누릅니다.
3. 인용 아래에 메모를 씁니다.
4. **복사**를 누르면 전체 리뷰가 클립보드에 들어가고, **저장**을 누르면 `.md` 파일로 저장됩니다.

iPhone과 iPad에서는 PDF가 전체 화면으로 나오고, 아래에 Notes 시트가 있습니다. 가장 좋은 사용을 위해 홈 화면에 추가하세요([저장과 데이터 유실](#저장과-데이터-유실) 참고).

## 출력 형식

리뷰는 다음과 같은 Markdown 파일 하나로 내보내집니다.

````markdown
# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1
---
[1p]
line 12
```
어쩌구저쩌구
```
여기 표현이 어색함. 더 짧게.

line 30-32
```
여러 줄에 걸친
선택 텍스트
```
값이 틀림, ±1.1 LSB.

---
[3p]
이 페이지 전체적으로 그림이 너무 작음.

---
## Export history
- 2026-12-01T14:03+09:00 · J. Doe · sha256:a1b2c3d4
- 2026-12-03T09:12+09:00 · M. Kwon · sha256:a1b2c3d4
````

각 요소의 의미:

| 요소 | 의미 |
|---|---|
| `# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1` | 헤더: PDF 파일명, 리뷰어 이름(이력에 나온 순서대로), PDF SHA-256 앞 8자, 줄 번호 알고리즘 버전. |
| `---` | 수평선. 각 페이지 블록 앞에 놓입니다. |
| `[1p]` | 페이지 표시. 숫자는 **PDF의 물리 페이지**(1부터)이며, 인쇄된 쪽번호가 아닙니다. |
| `line 12`, `line 30-32` | 인용이 나온 그 페이지의 줄 번호 또는 범위. |
| 펜스 코드 블록 (```` ``` ````) | PDF에서 가져온 인용 텍스트. |
| 인용 뒤의 일반 텍스트 | 그 인용에 대한 메모. |
| 첫 인용 앞의 텍스트 | 페이지 전체에 대한 메모. |
| 헤더 줄과 첫 `---` 사이의 문단 | 선택. PDF 전체에 대한 전체 코멘트(한 페이지가 아님). 비어 있으면 쓰지 않습니다. 이전 버전 앱은 헤더 텍스트로 보고 가져올 때 무시합니다. |
| `## Export history` | 내보내기 기록 제목. 각 줄은 시각, 사람, 그때 사용한 PDF 해시를 남깁니다. 복사와 저장 모두 항목을 추가합니다. |

메모는 Markdown으로 쓰며, 파일은 CommonMark/GFM 규칙을 따릅니다. 각 페이지 메모 뒤에는 다음 `---` 앞에 빈 줄이 하나 있어야 합니다. 없으면 마지막 문단이 제목으로 해석될 수 있습니다.

## LLM이 리뷰 파일을 처리할 때

LLM이 이 파일을 읽거나 이 파일을 채팅에 붙여 넣는 경우 다음과 같이 읽어 주세요.

- **인용 텍스트가 1차 기준**입니다. `line N`은 페이지 안의 위치를 알려 주는 힌트일 뿐입니다.
- 각 `[Np]` 블록은 PDF의 **물리 페이지 N**에 대한 메모입니다.
- 헤더의 `sha256`은 검토된 PDF 판을 식별합니다. 다른 판의 PDF를 가지고 있다면 줄 번호 대신 인용 텍스트로 위치를 찾으세요.
- 헤더 줄과 첫 `---` 사이에 텍스트가 있으면 PDF 전체에 대한 전체 코멘트입니다.
- 파일 끝의 내보내기 이력은 누가 언제 내보냈는지를 보여 줍니다.

## AI 기능 (선택)

**설정 ▸ AI**에서 제공자를 추가하기 전까지는 꺼져 있습니다. 제공자는 Claude(본인 API 키)와, Ollama, LocalAI, OpenAI 또는 직접 입력한 주소의 OpenAI 호환 서버를 쓸 수 있습니다.

**AI** 메뉴에는 다음 기능이 있습니다:

- **코멘트 다듬기:** 커서가 있는 코멘트(또는 선택한 부분)를 저자에게 보낼 문장으로 다듬습니다. 인용은 바꾸지 않습니다.
- **이 인용에 대해 질문:** 커서가 있는 인용에 대해 그 페이지 텍스트를 참고해 묻습니다(설명, 번역, 앞뒤와 모순 확인 등).
- **이 PDF와 코멘트 대조:** 이전 판에 쓴 코멘트가 지금 PDF에 반영됐는지 코멘트마다 판정합니다. 새 판에 리뷰를 가져온 뒤에 쓰면 좋습니다.
- **리뷰 코멘트 제안:** 고른 페이지에서 오타, 수치·용어 불일치 등을 찾아 코멘트를 제안합니다.

결과는 직접 누르기 전까지 메모에 들어가지 않습니다. 제안된 인용은 PDF 텍스트와 대조해 확인합니다.

작업은 뒤에서 돌아가며, 결과는 AI 패널(메모 아래, 또는 별도 창)에 쌓입니다. 우클릭 메뉴와 선택 영역 옆 AI 버튼은 AI 설정에서 켜야 나타납니다(기본은 꺼짐).

보내지는 것은 앱이 추출한 줄 번호 포함 텍스트뿐이며, PDF 파일 자체는 보내지 않습니다.

키: 브라우저에서는 `localStorage`에 저장되며, 같은 도메인의 다른 앱도 읽을 수 있습니다. 사용 한도를 설정한 키를 쓰세요. 데스크톱 앱에서는 OS 키체인으로 암호화됩니다.

웹 앱에서 로컬 서버를 쓰려면 서버가 이 사이트의 origin을 허용해야 합니다. Ollama는 `OLLAMA_ORIGINS=https://isaack.dev`, LocalAI는 `CORS=true`와 `CORS_ALLOW_ORIGINS=https://isaack.dev`를 설정합니다. 평문 `http`로는 `http://localhost`와 `127.0.0.1`만 연결됩니다. 데스크톱 앱에는 이런 제약이 없습니다.

Ollama는 기본 문맥 길이가 짧아서, 긴 문서는 여러 번의 요청으로 나눠 보냅니다(설정 ▸ AI ▸ 요청당 최대 글자 수).

## 키보드 단축키

앱에서 `?`를 누르면 이 표를 볼 수 있습니다.

| 위치 | 키 | 동작 |
|---|---|---|
| Notes 편집기 | `PageDown` / `PageUp` | 다음/이전 페이지 메모로 이동. PDF도 같은 페이지로 이동합니다. |
| Notes 편집기 | `Alt+PageDown` / `Alt+PageUp` | 메모가 있는 다음/이전 페이지로 이동. |
| 어디서나 | `Alt+G` | 페이지 번호로 이동 |
| PDF 창 | `PageDown` / `PageUp` | PDF를 한 페이지 이동. Notes도 따라갑니다. |
| PDF 창 | `Q` (또는 `Alt+Q`) | 선택한 텍스트 인용 |
| 어디서나 | `Ctrl+S` | `.md` 파일 저장 |
| 어디서나 | `Ctrl+Shift+E` | 리뷰 전체 복사 |
| 어디서나 | `Alt+U` | 업데이트 창 열기(업데이트가 있을 때) |
| 편집기 밖 | `?` | 단축키 표 보기 |

Mac에서는 표의 `Ctrl` 자리에 `Cmd`를 씁니다. Mac 노트북에서는 `Fn+↑` / `Fn+↓`가 PageUp / PageDown이고, `Fn+Option+↑` / `Fn+Option+↓`가 Alt+PageUp / Alt+PageDown입니다.

`Q`는 입력 가능한 요소에 포커스가 없고 선택 영역이 PDF 텍스트 레이어 안에 있을 때만 인용합니다. 앱은 `Ctrl+PageUp/Down`(브라우저 탭 전환), `Ctrl+Shift+Q`(ChromeOS 로그아웃; Mac에서는 `Cmd+Shift+Q`가 로그아웃), `Ctrl+Shift+C`(개발자 도구), `Ctrl+G`(다음 찾기), `Alt+↑/↓`(편집기 키) 같은 키는 사용하지 않습니다.

## 저장과 데이터 유실

메모와 문서 정보는 브라우저의 IndexedDB에 저장됩니다. 데이터는 기기와 브라우저마다 따로 있습니다.

- **Safari는 데이터를 지울 수 있습니다.** 설치하지 않은 사이트를 7일 동안 쓰지 않으면 Safari가 그 사이트의 데이터를 지울 수 있습니다. 홈 화면에 추가한 앱은 예외로 알려져 있지만 확인이 필요합니다. iPhone과 iPad에서는 홈 화면에 추가하는 것을 권장합니다.
- **사이트 데이터를 지우면 메모도 지워집니다.** 같은 도메인의 다른 앱에서 데이터를 지울 때도 이 앱의 메모가 함께 지워집니다.
- **정기적으로 내보내세요.** 앱에는 "내보내지 않은 변경 있음" 표시가 있습니다. 브라우저 밖에 사본을 두려면 `.md` 파일로 내보내세요.
- **PWA와 Electron의 메모는 서로 다른 저장소입니다.** 둘 사이에 옮기려면 내보내기와 가져오기를 사용해야 합니다.

PDF 보관 방식 설정:

- **세션만(기본):** PDF는 메모리에만 둡니다. 다시 열려면 파일을 다시 선택하면 되고, 메모는 해시로 복원됩니다.
- **경로와 메모만:** 위치 정보만 저장합니다. Electron은 파일 경로로 자동으로 다시 엽니다. Chromium은 클릭 한 번으로 권한을 다시 승인합니다. Safari, iOS, Firefox에서는 위치를 저장할 수 없으므로 파일명만 보여 주고 다시 선택을 요청합니다.

## 같은 도메인의 앱은 격리되지 않습니다

GitHub Pages에서는 같은 계정의 다른 프로젝트들이 같은 origin(`<owner>.github.io`)을 공유합니다. 경로는 다르지만 **저장소는 경로 단위로 나뉘지 않습니다.** Cache Storage, IndexedDB, localStorage, BroadcastChannel, Web Locks가 모두 origin 단위로 공유됩니다.

- 같은 `github.io` 도메인의 다른 앱은 이 앱의 저장소를 보거나 건드릴 수 있습니다. 이 앱은 `pdf-reviewer…` 접두어를 붙인 이름만 쓰고, 다른 데이터는 정리하지 않습니다.
- 다른 앱이 루트(`/`) 범위로 service worker를 등록하면, `/pdf-reviewer/` 요청에 그 앱의 `index.html`이 응답할 수 있습니다. 서비스 워커가 있는 사용자 사이트(`<owner>.github.io`)를 운영한다면 범위를 확인하세요.
- 같은 도메인의 다른 앱에서 사이트 데이터를 지우면 이 앱의 메모도 지워집니다.

## 알려진 한계

메모 안에 닫히지 않은 HTML 블록(예: `<!--`, `<pre>`)이 있으면, CommonMark 렌더러에서 뒤따르는 `---`가 삼켜져 페이지가 합쳐질 수 있습니다. 앱의 파서에는 영향이 없습니다. Markdown 뷰어로 렌더링할 계획이라면 메모의 HTML 블록을 닫아 주세요.

## 지원 플랫폼

| 플랫폼 | 지원 수준 |
|---|---|
| 데스크톱 Chrome / Edge (PWA) | 1순위. 창 분리, 같은 파일에 덮어쓰기 저장(File System Access API). |
| iPhone Safari (PWA) | 필수. 한 화면 레이아웃과 Notes 시트. Web Share로 저장. 홈 화면 추가 권장. 최소 지원 iOS 버전: **iOS 17 이상(확인 필요)**. |
| iPad Safari (PWA) | 필수. 2분할 레이아웃. 창 분리 없음. |
| Firefox 데스크톱 | Best effort. 설치형 PWA 없음. |
| Electron (Windows, macOS, Linux) | **계획 중.** |

PWA는 HTTPS 또는 `localhost`에서만 동작합니다. `file://`은 지원하지 않습니다.

## UI 언어

영어, 한국어, 일본어, 독일어, 프랑스어, 이탈리아어, 스페인어, 포르투갈어(`en`, `ko`, `ja`, `de`, `fr`, `it`, `es`, `pt`)를 지원합니다. 기본값은 브라우저 언어이고, 지원하지 않는 언어는 영어를 씁니다. 출력 형식은 UI 언어와 관계없이 고정되어 있습니다. 문서는 영어와 한국어로만 작성됩니다.

## 의견과 버그 제보

버그 신고와 기능 요청은 [GitHub Issues](https://github.com/Isaac-Kwon/pdf-reviewer/issues/new/choose)에 남겨 주세요. 버그 리포트와 기능 요청 양식이 준비되어 있습니다. 앱에서는 **도움말 ▸ 문제 신고…** 메뉴를 쓰면 됩니다.
웹 버전과 빌드는 **도움말 ▸ PDF Reviewer 정보**에서 확인해 함께 적어 주세요.
이슈는 공개됩니다. 개인 PDF, 검토 파일, 메모, API 키나 키가 들어 있는 설정 내보내기 파일은 첨부하지 마세요. PDF를 설명하거나, 문제를 재현할 수 있는 공개 PDF를 공유해 주세요.
한국어로 작성해도 됩니다.

## 저장소 구조

```
apps/web/            PWA (웹 앱 전체)
apps/electron/       Electron 셸 (계획 중)
packages/core/       출력 형식 파서/직렬화, 줄 번호 알고리즘, 재매칭 (DOM 없음)
packages/merge/      LaTeX 병합 모듈과 CLI (reviewable-merge)
latex/reviewable/    reviewable.sty, 문서, TeX 테스트
fixtures/            테스트용 PDF와 스냅샷
docs/                설계 문서, 수동 테스트 체크리스트
```

## 개발

Node.js가 필요합니다.

```sh
npm install
npm run dev      # http://localhost:5173/pdf-reviewer/
npm test         # 단위 테스트
npm run e2e      # 엔드투엔드 테스트 (Playwright)
npm run build    # 프로덕션 빌드
```

## LaTeX 애드온

제공 중입니다. `reviewable.sty`는 LaTeX로 빌드한 PDF에 위치 정보를 넣고, `reviewable-merge`는 리뷰 코멘트를 `.tex` 소스에 병합합니다.

- **reviewable.sty:** [latest.zip](https://isaac-kwon.github.io/pdf-reviewer/latex/latest.zip)을 내려받으세요. 버전별 `reviewable-<version>.zip`과 목록 [index.json](https://isaac-kwon.github.io/pdf-reviewer/latex/index.json)도 같은 위치(https://isaack.dev/pdf-reviewer/latex/)에 있습니다. `latex/reviewable/README.md`를 보세요.
- **reviewable-merge:** `npm install -g reviewable-merge` (또는 `npx reviewable-merge`).

## 계획

- **Electron 데스크톱 앱:** Windows, macOS, Linux용 설치본과 자동 업데이트. 아직 제공되지 않습니다.

## 라이선스

MIT. Copyright (c) 2026 Minjae Isaac Kwon. 자세한 내용은 `LICENSE` 파일을 보세요.

제3자 라이선스 고지는 앱과 함께 배포되는 `THIRD_PARTY_NOTICES`에 있습니다. pdf.js(Apache-2.0)와 포함된 CMap, 표준 폰트, WASM 디코더, CodeMirror(MIT)가 포함됩니다.
