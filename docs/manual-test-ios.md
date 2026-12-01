# iPhone / iPad 수동 테스트 체크리스트 · iPhone / iPad Manual Test Checklist

CI의 Playwright WebKit은 iOS Safari가 아닙니다. 터치 선택, 선택 메뉴, 메모리 한도, 홈 화면 앱 동작은 실기기에서만 확인할 수 있습니다. 릴리스 전에 이 체크리스트를 실기기에서 돌리고 아래 결과표를 기록하세요.

The Playwright WebKit used in CI is not iOS Safari. Touch selection, the iOS selection menu, memory limits and Home Screen app behavior can only be checked on real devices. Run this checklist on real devices before each release and record the results in the table at the end.

**준비 / Preparation**
- 테스트용 PDF 두 개: 짧은 한글 PDF(또는 2단 영문 논문)와 **50쪽 이상** PDF / Two test PDFs: a short Korean (or two-column English) PDF, and a **50+ page** PDF.
- 데스크톱에서 만든 리뷰 `.md` 한 개. 영역 인용(`area`)과 `src` 필드가 들어 있어야 함 / One review `.md` made on desktop, containing area quotes (`area`) and `src` fields.
- 테스트 전 앱 데이터를 지우고 시작하거나, 새 프로필을 사용 / Start from cleared app data or a fresh profile.

---

## A. iPhone Safari (브라우저 탭 / Safari tab) 및 홈 화면 앱 / Home Screen app

Run each item in both the Safari tab and the Home Screen app, unless noted.

### A1. 파일 앱에서 PDF 열기 / Open a PDF from the Files app
- [ ] 파일 앱에서 PDF를 고르면 PDF가 열리고 Notes 시트가 보인다. / Choosing a PDF in the Files app opens it, and the Notes sheet is visible.
- [ ] Open a PDF from Files: the PDF opens and the Notes sheet is shown.

### A2. 터치 선택과 Quote 버튼 / Touch selection and the Quote button
- [ ] PDF 텍스트를 길게 눌러 선택한다. 선택이 잡힌다. / Long-press PDF text. The selection is made.
- [ ] Quote 버튼이 iOS 선택 메뉴(복사, 찾기 등)와 겹치지 않는다. / The Quote button does not overlap the iOS selection menu (Copy, Look Up, etc.).
- [ ] Quote를 누르면 시트의 현재 페이지 메모에 `line N`과 펜스 인용이 들어간다. / Tapping Quote inserts `line N` and a fenced quote into the current page's note in the sheet.
- [ ] 인용 텍스트가 실제 선택한 내용과 같다(줄 순서, 줄 바꿈). / The quoted text matches the selection (line order and line breaks).
- [ ] Tap Quote: the quote is inserted into the note on the sheet, and the quote text matches what was selected.

### A3. ◀ ▶ 버튼과 스와이프로 페이지 이동 / Page navigation with ◀ ▶ and swipe
- [ ] 시트의 `◀` / `▶` 버튼으로 페이지를 넘기면 PDF도 같은 페이지로 이동한다. / Tapping `◀` / `▶` on the sheet moves the PDF to the same page.
- [ ] 시트 머리를 좌우로 스와이프하면 페이지가 넘어가고 PDF도 함께 이동한다. / Swiping the sheet header left or right changes the page, and the PDF moves with it.
- [ ] PDF를 손으로 스크롤하면 화면 중앙의 페이지로 메모가 따라간다. / Scrolling the PDF by hand makes the note follow the page at the center of the screen.
- [ ] 편집기에 포커스가 있을 때 PDF를 스크롤하면 메모는 바뀌지 않고 "PDF는 N p를 보는 중" 배지만 뜬다. / With focus in the editor, scrolling the PDF does not change the note; only the "PDF is on page N" badge appears.
- [ ] Use `◀` / `▶` and swipe: the PDF follows the note page. Scroll the PDF: the note follows, except while the editor has focus.

### A4. Web Share로 저장 / Save with Web Share
- [ ] 저장 버튼을 누르면 iOS 공유 시트가 뜬다. / Tapping Save opens the iOS share sheet.
- [ ] "파일에 저장"으로 `<pdf이름>.review.<리뷰어>.md` 파일이 저장되고, 파일 앱에서 열면 내용이 맞다. / "Save to Files" saves `<pdf name>.review.<reviewer>.md`, and the content is correct when opened in Files.
- [ ] 메일이나 메신저로 보낼 수 있다. / The file can be sent by Mail or a messaging app.
- [ ] 복사 버튼으로 전체 리뷰가 클립보드에 들어가고, 붙여 넣으면 저장한 파일과 같다. / Copy puts the full review on the clipboard, and pasting it gives the same content as the saved file.

### A5. 50쪽 이상 PDF의 메모리 / Memory with a 50+ page PDF
- [ ] 50쪽 이상 PDF를 열고 처음부터 끝까지 스크롤한다. 탭이 새로고침되거나 죽지 않는다. / Open a 50+ page PDF and scroll from start to end. The tab does not reload or crash.
- [ ] 끝 페이지에서 인용하고, 처음 페이지로 돌아와 인용이 남아 있는지 확인한다. / Quote on the last page, go back to the first page, and confirm the quotes remain.
- [ ] 확대(줌)를 높인 상태에서도 같은 동작을 확인한다. / Repeat with a high zoom level.
- [ ] Scroll through all pages, quote on the last page and come back to check the quotes still exist. Repeat when zoomed in.

### A6. 데스크톱 리뷰 가져오기와 데이터 보존 / Importing a desktop review: data is preserved
- [ ] 데스크톱에서 만든 리뷰 `.md`(영역 인용과 `src` 포함)를 iPhone에서 가져온다. / Import the desktop review `.md` (with area quotes and `src`) on iPhone.
- [ ] 영역 인용과 `src`가 포함된 메모를 iPhone에서 편집한다(영역 선택은 숨겨져 있어도 됨). / Edit a note that contains area quotes and `src` on iPhone. Area selection is hidden on iPhone, which is fine.
- [ ] 편집하지 않은 부분의 영역 인용과 `src` 줄이 **바이트 그대로** 남는다. / The area quotes and `src` lines that were not edited remain **byte-for-byte identical**.
- [ ] 내보낸 파일을 데스크톱에서 열어 비교한다(헤더 저자 목록과 이력 한 줄 추가만 달라져야 함). / Compare the exported file on desktop: only the author list in the header and one history line should differ.
- [ ] Import the desktop review on iPhone, edit it, export it, and confirm the area quotes and `src` lines are unchanged.

### A7. 홈 화면에 추가 / Add to Home Screen
- [ ] Safari 공유 메뉴에서 "홈 화면에 추가"를 하면 앱 아이콘이 생긴다. / "Add to Home Screen" from the Safari share menu creates an app icon.
- [ ] 홈 화면 앱을 열면 독립 창(standalone)으로 뜨고, 그 안에서 PDF를 열고 메모를 저장할 수 있다. / The Home Screen app opens in standalone mode, and you can open a PDF and save notes in it.
- [ ] 홈 화면 앱을 완전히 닫았다 다시 열면 같은 PDF의 메모가 복원된다(PDF는 다시 선택). / Fully close and reopen the Home Screen app: the notes for the same PDF are restored (after choosing the PDF again).
- [ ] 브라우저 탭과 홈 화면 앱의 메모는 서로 다른 저장소다(안내 문구 확인). / Notes in the Safari tab and in the Home Screen app are separate stores (check that the app says so).
- [ ] 설정에서 PDF 보관이 "경로와 메모만"이면 iOS는 파일명을 보여 주고 다시 선택을 요청한다. / With "Path and notes only", iOS shows the file name and asks you to choose the file again.
- [ ] Open the app from the Home Screen icon: it runs standalone, and notes survive closing and reopening.

### A8. Notes 시트 동작 (자동 테스트로 확인할 수 없는 부분) / Notes sheet behavior (not coverable by CI)
- [ ] 손잡이(시트 맨 위 막대)를 손가락으로 끌면 접힘 / 절반 / 전체 중 가까운 높이로 붙는다. 시트 머리의 `▾` `▴` 버튼도 같은 일을 한다. / Dragging the handle (the bar at the top of the sheet) with a finger snaps to collapsed / half / full. The `▾` `▴` buttons in the header do the same.
- [ ] 접힌 시트에서 현재 페이지(`12p`)와 메모 첫 줄이 보이고, 시트 머리를 탭하면 절반으로 열린다. / The collapsed sheet shows the page (`12p`) and the first line of the note; tapping the header opens it to half.
- [ ] 시트 머리를 좌우로 쓸어 넘기면(손가락 스와이프) 페이지가 바뀌고 PDF도 따라온다. 세로로 끌면 시트 높이만 바뀐다. 시트 안에서 세로 스크롤이 페이지 전체를 끌어당기지(고무줄) 않는다. / A finger swipe left/right on the sheet header changes the page and the PDF follows; a vertical drag only resizes the sheet. Scrolling inside the sheet does not rubber-band the whole page.
- [ ] 메모 입력란을 탭해 화상 키보드를 올리면 시트가 키보드 위로 올라오고 입력 중인 줄이 가려지지 않는다. 키보드를 내리면 원래 높이로 돌아온다. 한글 조합 중에도 같다. / Tap the editor to raise the on-screen keyboard: the sheet moves above the keyboard and the line being typed stays visible. Dismissing the keyboard restores the height. Same while composing Korean.
- [ ] 입력란 탭 시 Safari가 화면을 확대하지 않는다(입력 글꼴 16px 이상). / Safari does not zoom the page when the editor is tapped (input font is 16px or larger).
- [ ] 노치 / 홈 인디케이터가 있는 기기에서 시트 바닥과 PDF 위쪽 도구 막대가 안전 영역에 가려지지 않는다(브라우저 탭과 홈 화면 앱 모두, 가로 방향 포함). / On devices with a notch / home indicator, the bottom of the sheet and the top PDF toolbar are not hidden by the safe area (Safari tab and Home Screen app, also in landscape).
- [ ] `⋯` 메뉴에서 복사 / 저장 / 가져오기 / 전체 보기 / 정보가 동작한다. 저장은 공유 시트를 연다. / The `⋯` menu offers Copy / Save / Import / Full view / About; Save opens the share sheet.
- [ ] ☰ 아웃라인은 아래에서 올라오는 목록 시트로 열리고, 항목을 탭하면 닫히며 해당 페이지로 이동한다. / ☰ Outline opens as a list sheet from the bottom; tapping an entry closes it and goes to that page.
- [ ] 가로로 돌린 iPhone(폭 768px 이상이어도 높이 500px 미만)에서도 시트 레이아웃이 유지된다. / A landscape iPhone (even when 768 px or wider, as long as it is under 500 px tall) keeps the sheet layout.
- [ ] 이 기기에서는 창 분리, 영역 선택, 보기 좋은 편집 모드, 여백 마커 버튼이 보이지 않는다. 줄 번호 오버레이 기본값은 꺼짐. / No pane-detach, area-selection, pretty-editor or margin-marker controls are visible. The line number overlay is off by default.
- [ ] Drag the handle, swipe the header, raise the keyboard, rotate the device, and check the safe areas as described above.

---

## B. iPad Safari

### B1. 2분할 레이아웃 / Two-pane layout
- [ ] 가로 방향에서 왼쪽 PDF, 오른쪽 Notes로 2분할된다. 세로 방향에서는 상하 분할. / In landscape, PDF is on the left and Notes on the right. In portrait, the panes are stacked.
- [ ] 가운데 경계를 드래그해 너비를 바꿀 수 있다. / The divider can be dragged to change the width.
- [ ] 창 분리(⧉) 버튼이 없다. / There is no pane-window (⧉) button.

### B2. C1 기능 1–4번 (외장 키보드 포함) / C1 items 1–4 (including external keyboard)
- [ ] 드래그로 텍스트를 선택하고 Quote 버튼 또는 `Q`로 인용한다. Ctrl+Z(Cmd+Z)로 취소된다. / Select text by dragging, quote with the Quote button or `Q`. Undo with Cmd+Z / Ctrl+Z works.
- [ ] 줄 번호 오버레이 번호와 인용의 `line` 번호가 일치한다. / Line numbers in the overlay match the `line` numbers in quotes.
- [ ] 한글 입력 중 `PageDown` → 입력 중인 글자가 유지되고 다음 페이지 메모로 바뀌며 PDF도 이동한다. / While composing Korean text, `PageDown` keeps the text, moves to the next page's note, and moves the PDF.
- [ ] 편집기에 포커스가 있을 때 PDF 스크롤이 메모 페이지를 바꾸지 않는다. / With focus in the editor, scrolling the PDF does not change the note page.

### B3. 외장 키보드 단축키 / External keyboard shortcuts
- [ ] `PageDown` / `PageUp`, `Alt+PageDown` / `Alt+PageUp`, `Alt+G`, `Ctrl+S`(Cmd+S), `Ctrl+Shift+E`(Cmd+Shift+E), `?`가 README 표와 같이 동작한다. / `PageDown` / `PageUp`, `Alt+PageDown` / `Alt+PageUp`, `Alt+G`, `Ctrl+S` (Cmd+S), `Ctrl+Shift+E` (Cmd+Shift+E) and `?` work as in the README table.
- [ ] Q로 인용할 때 포커스가 편집기 밖이고 선택이 PDF 텍스트 레이어 안일 때만 동작한다. / `Q` quotes only when focus is outside the editor and the selection is in the PDF text layer.
- [ ] 키보드 없이 화면 터치만으로도 PDF를 열고 인용하고 저장할 수 있다. / Without a keyboard, you can still open, quote and save using touch only.

### B4. 저장 / Saving
- [ ] Web Share(공유 시트) 또는 다운로드로 `.md`가 저장된다. / The `.md` is saved through Web Share (share sheet) or as a download.
- [ ] 파일 이름이 `<pdf이름>.review.<리뷰어>.md`(리뷰어 이름이 없으면 `<pdf이름>.review.md`)이다. / The file name is `<pdf name>.review.<reviewer>.md` (or `<pdf name>.review.md` with no reviewer name).

### B5. Safari 분할 보기 / Safari Split View
- [ ] Safari 분할 보기(Split View)에서 다른 앱과 나란히 열어도 메모가 유지되고 인용이 동작한다. / In Safari Split View next to another app, notes are kept and quoting works.

### B6. 세로 방향 상하 분할 / Portrait stacked split
- [ ] 세로로 들면 위에 PDF, 아래에 Notes가 쌓이고, 가운데 가로 경계를 끌어 높이를 바꿀 수 있다(외장 키보드가 있으면 ↑ ↓ 키도). 폭이 768px 미만인 iPad(예: 분할 보기)는 iPhone 시트 레이아웃으로 바뀐다. / In portrait the PDF is on top and Notes below, and the horizontal divider can be dragged (or moved with the ↑ ↓ keys on an external keyboard). An iPad narrower than 768 px (for example in Split View) switches to the iPhone sheet layout.
- [ ] Rotate the iPad: side-by-side in landscape, stacked in portrait; notes and the PDF position are kept.

---

## 결과표 / Results Table

| 날짜 / Date | 기기 / Device | iOS 버전 / iOS version | 앱 / App (Safari tab / Home Screen app / iPad Safari) | 항목 / Item | 결과 / Pass / Fail | 비고 / Notes |
|---|---|---|---|---|---|---|
| YYYY-MM-DD | e.g. iPhone 15 | e.g. 17.x | Safari tab | A2 | Pass / Fail | |
| | | | | | | |
| | | | | | | |

- 테스트한 PDF 이름과 쪽수를 비고에 함께 적으세요. / Also write the name and page count of the PDF you tested in Notes.
