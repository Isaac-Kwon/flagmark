# PDF Reviewer

English · [한국어](README.ko.md)

PDF Reviewer lets you review any PDF in a browser. The PDF is on the left and a Markdown note pane is on the right, with one note per page. Select text in the PDF and it is added to the note as a quote with its line number. When you are done, you get one Markdown file that people and LLMs can both read directly.

- **Live app:** https://flagmark.isaack.dev/ (the old addresses isaack.dev/pdf-reviewer/ and isaac-kwon.github.io/pdf-reviewer/ redirect here)
- **Privacy:** There are no accounts and no app servers. Your PDFs and notes never leave your device. Optional AI features send only the text you choose, directly from your device to the AI provider you set up.
- **Issues:** https://github.com/Isaac-Kwon/pdf-reviewer/issues
- **License:** MIT

## What it does

- Left pane: the PDF, with text selection and page navigation.
- Right pane: Notes, a Markdown editor with one note per PDF page.
- Drag-select text, then press **Quote** to insert `line N` and the selected text into the current page's note.
- Export as one `.md` file with **Copy** (paste into an LLM chat) or **Save**.
- **File ▸ Email version…** gives the same review as plain text for an email to the author: `1. p. 3, ll. 12–14: "quote"` followed by the comment. When the PDF was typeset with LaTeX `lineno`, the line numbers printed in its margin are used; otherwise the quote alone locates the comment. Copying it is not an export (no history entry). The format is yours to define: pick a preset or build it from drag-and-drop blocks (page, line numbers, quote, comment, …, with text around each), or write it as a template such as `{n}. p. {page}, {lines}: "{quote}"`, plus an optional greeting and closing. Each case has its own template: a quote with printed line numbers, a quote without them, a marked area without text, and a page comment. Formats export to and import from JSON.
- Reopen the same PDF later and your notes are restored. The notes are keyed by the PDF's SHA-256 hash.

The position information is only the page number, line number and quoted text. The app does not guess section names or captions.

## Quick start

1. Open the app and choose a PDF (or drag it in).
2. Select the text you want to comment on, then press **Quote**.
3. Write your note under the quote.
4. Press **Copy** to paste the whole review into a chat, or **Save** to save a `.md` file.

On iPhone and iPad, the PDF is shown full screen with a Notes sheet below it. Add the app to your Home Screen for the best experience (see [Storage](#storage-and-data-loss)).

## Output format

A review exports as a single Markdown file like this:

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

What each element means:

| Element | Meaning |
|---|---|
| `# review: report.pdf · J. Doe, M. Kwon · sha256:a1b2c3d4 · lineAlgo:1` | Header: PDF file name, reviewer names (from the history, in first-appearance order), the first 8 hex characters of the PDF's SHA-256, and the line-numbering algorithm version. |
| `---` | Horizontal rule. Each page block starts after one. |
| `[1p]` | Page marker. The number is the **physical PDF page** (counted from 1), not the printed page number. |
| `line 12`, `line 30-32` | Line number or range on that page where the quote comes from. |
| Fenced block (```` ``` ````) | The quoted text from the PDF. |
| Plain text after a quote | Your note about that quote. |
| Plain text before the first quote | A page-level note about the whole page. |
| Paragraph(s) between the header line and the first `---` | Optional overall comment about the whole PDF (not one page); left out when empty. Older app versions treat it as header text and ignore it on import. |
| `## Export history` | Heading for the export log. Each line records a time, a person, and the PDF hash used at that time. Copy and Save both add an entry. |

Notes are written in Markdown, and the file follows CommonMark/GFM rules. Each page note must be followed by one blank line before the next `---`. Without it, the last paragraph could become a heading.

## For LLMs processing a review file

If you are an LLM (or pasting this file into one), please read it this way:

- The **quoted text is the primary reference**. `line N` is only a position hint within the page.
- Each `[Np]` block is a note on the PDF's **physical page N**.
- The header `sha256` identifies the PDF version that was reviewed. If you have a different version of the PDF, find quotes by their text rather than by line number.
- Text between the header line and the first `---`, if any, is an overall comment about the whole PDF.
- The export history at the end lists who exported the file and when.

## AI features (optional)

AI is off until you add a provider in **Settings ▸ AI**. Providers: Claude (your own API key), or any OpenAI-compatible server: Ollama, LocalAI, OpenAI, or a custom URL.

The **AI** menu offers:

- **Polish comment:** polishes the wording of the comment you are editing. The quote is not changed.
- **Ask about this quote:** asks a question about a selected quote, with the text of nearby pages.
- **Check comments against this PDF:** checks earlier comments against this edition, for example after importing a review onto a new edition.
- **Suggest review comments:** proposes comments for the whole document.

Nothing is added to notes until you click. Suggested quotes are checked against the PDF text.

Tasks run in the background and their results collect in the AI panel (below the notes, or in its own window). The right-click menu and the AI button next to a selection are off until you switch them on in AI settings.

Only the app's extracted, line-numbered text is sent, never the PDF file.

Keys: in the browser they are stored in `localStorage`, which other apps on the same domain can read, so use a key with a spending limit. In the desktop app they are encrypted with the OS keychain.

Local servers from the web app must allow this site's origin: `OLLAMA_ORIGINS=https://flagmark.isaack.dev` for Ollama, or `CORS=true` and `CORS_ALLOW_ORIGINS=https://flagmark.isaack.dev` for LocalAI. Over plain `http`, only `http://localhost` and `127.0.0.1` are reachable. The desktop app has no such limits.

Ollama's default context window is small, so long documents are split into several requests (Settings ▸ AI ▸ max characters per request).

## Keyboard shortcuts

Press `?` in the app to see this table.

| Where | Key | Action |
|---|---|---|
| Notes editor | `PageDown` / `PageUp` | Next/previous page note. The PDF moves to the same page. |
| Notes editor | `Alt+PageDown` / `Alt+PageUp` | Next/previous page that has a note. |
| Anywhere | `Alt+G` | Go to a page number |
| PDF pane | `PageDown` / `PageUp` | Move the PDF one page. Notes follows. |
| PDF pane | `Q` (or `Alt+Q`) | Quote the current text selection |
| Anywhere | `Ctrl+S` | Save the `.md` file |
| Anywhere | `Ctrl+Shift+E` | Copy the review output |
| Anywhere | `Alt+U` | Open the update dialog (when an update is available) |
| Outside the editor | `?` | Show the shortcut table |

On a Mac, use `Cmd` where this table says `Ctrl`. On a MacBook keyboard, `Fn+↑` / `Fn+↓` act as PageUp / PageDown, and `Fn+Option+↑` / `Fn+Option+↓` act as Alt+PageUp / Alt+PageDown.

`Q` only quotes when focus is not in an editable field and the selection is in the PDF's text layer. The app avoids `Ctrl+PageUp/Down` (browser tabs), `Ctrl+Shift+Q` (logs out on ChromeOS; `Cmd+Shift+Q` logs out on Mac), `Ctrl+Shift+C` (developer tools), `Ctrl+G` (find next) and `Alt+↑/↓` (editor keys).

## Storage and data loss

Notes and document metadata are stored in your browser's IndexedDB. The data is per device and per browser.

- **Safari may delete data.** Safari can clear a website's data if you do not use the site for 7 days. Apps added to the Home Screen are reported to be exempt, but this is still to be confirmed. On iPhone and iPad, adding the app to the Home Screen is recommended.
- **Clearing site data deletes notes.** If you clear data for the domain (including from another app on the same domain), this app's notes are deleted too.
- **Export regularly.** The app shows an "unexported changes" indicator. Export to a `.md` file so you have a copy outside the browser.
- **PWA and Electron store notes separately.** Moving notes from one to the other requires export and import.

PDF storage has a setting:

- **Session only (default):** the PDF stays in memory. Reopen it by choosing the file again, and your notes are restored by hash.
- **Path and notes only:** only the location is stored. In Electron, the file reopens from its path. In Chromium, you grant permission again with one click. In Safari, iOS and Firefox, the app can only show the file name and asks you to choose the file again.

## Same-origin apps are not isolated

The live app has its own host. This section applies when you serve a build from a GitHub Pages project path (`<owner>.github.io/<repo>/`, built with `BASE_PATH=/<repo>/`): other projects from the same account share one origin (`<owner>.github.io`). They are served from different paths, but **storage is not separated by path**. Cache Storage, IndexedDB, localStorage, BroadcastChannel and Web Locks are all shared per origin.

- Other apps on the same `github.io` domain can see and affect this app's storage. This app uses its own prefixed names (`pdf-reviewer…`) and does not clean up anything else.
- A service worker registered by another app at the root scope (`/`) can answer `/<repo>/` requests with that app's own `index.html`. If you run a user site (`<owner>.github.io`) with a service worker, check its scope.
- Deleting site data for the domain from another app also deletes this app's notes.

## Known limitation

If a note contains an unclosed HTML block (for example `<!--` or `<pre>`), a CommonMark renderer may swallow the `---` that follows it, merging the pages. The app's own parser is not affected. Close HTML blocks in your notes if you plan to render the file in a Markdown viewer.

## Supported platforms

| Platform | Support |
|---|---|
| Desktop Chrome / Edge (PWA) | Primary. Pane windows, File System Access API for saving over the same file. |
| iPhone Safari (PWA) | Required. Single-column layout with a Notes sheet. Save with Web Share. Add to Home Screen recommended. Minimum iOS version: **iOS 17+ (to be confirmed)**. |
| iPad Safari (PWA) | Required. Two-pane layout. No pane windows. |
| Firefox desktop | Best effort. No installable PWA. |
| Electron (Windows, macOS, Linux) | **Planned.** |

The PWA needs HTTPS or `localhost`. `file://` is not supported.

## UI languages

English, Korean, Japanese, German, French, Italian, Spanish and Portuguese (`en`, `ko`, `ja`, `de`, `fr`, `it`, `es`, `pt`). The browser language is used by default, and English is used for unsupported languages. The output format is fixed and does not change with the UI language. These documents are written in English and Korean only.

## Feedback and bug reports

Report bugs and request features on [GitHub Issues](https://github.com/Isaac-Kwon/pdf-reviewer/issues/new/choose), which provides bug report and feature request forms. In the app, use **Help ▸ Report a problem…**.
Include the web version and build from **Help ▸ About PDF Reviewer**.
**Help ▸ Debug information…** shows usage info (JSON: versions, build, browser and screen, settings, AI providers without keys, whether a document is open with page and noted-page counts, and how often each menu command was used; shortcuts are not counted) and logs (text: console messages, uncaught errors and app events). Logging is off by default: start and stop it there or with **Help ▸ Record debug log**, and pick a level (Errors only / Warnings and errors / Info / Verbose). Info adds app events (version, window, screen and settings when recording starts; commands, dialogs, setting changes, documents opened and closed, updates, exports, AI jobs); Verbose adds every input (clicks with the button and position, focus, key combinations, scrolling, zoom, window size, drag and drop, page changes), enough to replay a session. Typed text is never recorded, only how many characters were typed, and visible text is used as a label only when it is one of the app's own UI strings. While recording, entries at that level are kept on this device (newest 5000, shared by all windows, kept across reloads) until you stop. The desktop app's main-process log, written to `<userData>/logs/shell.log` (see `apps/electron/README.md`), follows the same setting. Use **Copy**, **Save**, or **Reset counters** / **Clear**. Nothing is sent anywhere automatically, and nothing includes PDFs, notes, file names, document hashes or API keys.
Issues are public. Do not attach private PDFs, review files, notes, or API keys or settings exports that contain keys. Describe the PDF, or share a public one that reproduces the problem.
Korean is fine too.

## Repository layout

```
apps/web/            PWA (the whole web app)
apps/electron/       Electron shell (planned)
packages/core/       Output format parser/serializer, line-number algorithm, re-matching (no DOM)
packages/merge/      LaTeX merge module and CLI (reviewable-merge)
latex/reviewable/    reviewable.sty, documentation, TeX tests
fixtures/            Test PDFs and snapshots
docs/                Design documents, manual test checklists
```

## Development

Requires Node.js.

```sh
npm install
npm run dev      # http://localhost:5173/
npm test         # unit tests
npm run e2e      # end-to-end tests (Playwright)
npm run build    # production build
```

## LaTeX add-on

Available. `reviewable.sty` adds position information to PDFs built with LaTeX, and `reviewable-merge` merges review comments back into the `.tex` sources.

- **reviewable.sty:** download [latest.zip](https://flagmark.isaack.dev/latex/latest.zip) (a versioned `reviewable-<version>.zip` and the list in [index.json](https://flagmark.isaack.dev/latex/index.json) are published next to it, also at https://flagmark.isaack.dev/latex/). See `latex/reviewable/README.md`.
- **reviewable-merge:** `npm install -g reviewable-merge` (or `npx reviewable-merge`).

## Planned

- **Electron desktop app:** installable Windows, macOS and Linux builds with automatic updates. Not yet available.

## License

MIT. Copyright (c) 2026 Minjae Isaac Kwon. See `LICENSE`.

Third-party licenses are listed in `THIRD_PARTY_NOTICES`, which is included with the app. This includes pdf.js (Apache-2.0) and its bundled CMaps, standard fonts and WASM decoders, and CodeMirror (MIT).
