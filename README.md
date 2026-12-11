<div align="center">

<img src="docs/assets/readme/icon.png" width="128" alt="PageDock app icon" />

<h1>PageDock</h1>

<p><strong>A floating PDF &amp; EPUB reader for macOS.</strong></p>

<p>Keep a book at the edge of your screen and come back to the exact page.</p>

<p>
  <a href="README.zh-CN.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <img src="https://img.shields.io/badge/version-0.1.0-6255CC?style=flat-square" alt="Version 0.1.0" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20%C2%B7%20Apple%20Silicon-0C0D10?style=flat-square" alt="macOS 13 or later on Apple Silicon" />
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white&style=flat-square" alt="Electron 45" />
  <img src="https://img.shields.io/badge/license-MIT-6255CC?style=flat-square" alt="License: MIT" />
</p>

<p>
  <img src="https://img.shields.io/github/stars/nmsn/page-dock?style=flat-square&color=6255CC" alt="GitHub stars" />
  <img src="https://img.shields.io/badge/status-beta-62C994?style=flat-square" alt="Status: beta" />
  <img src="https://img.shields.io/badge/PRs-welcome-62C994?style=flat-square" alt="PRs welcome" />
</p>

<p>
  <a href="https://github.com/nmsn/page-dock/releases/latest">
    <img src="https://img.shields.io/badge/⬇%20Download-PageDock%20for%20macOS-6255CC?style=for-the-badge" alt="Download PageDock for macOS" />
  </a>
</p>

<p>
  <a href="#download"><strong>Download</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#development">Development</a>
</p>

</div>

![PageDock library, PDF reader and EPUB reader](docs/assets/readme/hero.png)

## Why PageDock?

Most readers ask you to come to them. PageDock is designed to stay out of the way: a small window that sits above your work, docks to the edge of the screen, and remembers exactly where you stopped.

- **Read beside your work.** Keep a PDF or EPUB visible without switching apps.
- **Return instantly.** Reading position and zoom are restored for every book in your library, and EPUB preferences are remembered.
- **Search scanned pages.** Apple Vision OCR runs locally — no upload, no account.

> PageDock is at version 0.1.0 and under active development. The interface is currently in Simplified Chinese.

## Features

### Reading

- **PDF** — fit-width scrolling, selectable text layer, outline, search and 50–250% zoom.
- **EPUB** — reflowable text, chapter navigation, search, and font, line-spacing, color and background controls.
- **Progress** — page, scroll position and EPUB location are saved per book.

### Floating window

- The reader stays above other windows.
- Drag it near the **left or right edge** of the screen to snap it into place.
- Move the pointer away and the docked window tucks into a thin edge; hover the edge or press the global shortcut to bring it back.
- `⌥⇧R` shows or hides the reader from anywhere. Change it in **Library → •••**.

### Local OCR

- Scanned PDFs get selectable, searchable text with Apple Vision — entirely on your Mac.
- Choose **简体中文**, **English** or **中英混合**.
- Recognize the current page or the whole book; results are cached.
- Keep the original page, or switch to a **reflow** view.

### Library

- Add individual PDF/EPUB files or recursively scan folders.
- Refresh to detect changed or missing files; relink a missing file without losing progress.
- Remove a book from the library without touching the original file.
- Dark and light themes, plus EPUB font, color, background and line-spacing preferences.

## Download

**Requirements:** macOS 13 or later on Apple Silicon.

1. Download the latest `PageDock-<version>-arm64-mac.zip` from [GitHub Releases](https://github.com/nmsn/page-dock/releases/latest).
2. Unzip it and move **PageDock** to **Applications**.
3. On first launch, macOS may block the app because it is not notarized. Open **System Settings → Privacy & Security** and click **Open Anyway**.

PageDock checks for updates automatically, downloads them in the background, and installs when you restart.

> The app is signed but not notarized by Apple. The interface is currently in Simplified Chinese.

## Quick start

1. Open PageDock. The library window appears.
2. Click **文件** to add PDF/EPUB files, or **扫描目录** to scan a folder recursively. Your files stay where they are.
3. Click a book to open it in the reader.
4. Drag the reader near the left or right edge of the screen to dock it. Move the pointer away to tuck it into the edge.
5. Press `⌥⇧R` anywhere to show or hide the reader.
6. Use **目录** for the outline, **更多 → 搜索当前文档** to search, and **更多 → OCR** for scanned PDFs.

## Usage

### Library

- **文件** — add one or more PDF/EPUB files.
- **扫描目录** — recursively import every PDF/EPUB in a folder. Scanning the same folder updates existing entries and keeps their progress.
- **••• → 刷新书库** — check that files still exist and pick up changed files.
- **Right-click a book → 从书库移除…** — remove it and its progress, OCR cache and EPUB index. The original file is not touched.
- **Missing file** — click the row to locate the file again. Progress is kept.

### Reader

- **PDF** opens in fit-width scrolling mode with a selectable text layer. Use **A− / A＋** to zoom, **目录** to jump through the outline, and the bottom bar to scrub through pages.
- **EPUB** reflows to the window width. Use **目录** to jump between chapters, and adjust the font, line spacing, text color and background.
- **更多 → 搜索当前文档** searches native PDF text, OCR text and EPUB chapters. Select a result to jump to it.
- Reading position and PDF zoom are saved per book. EPUB appearance preferences are saved globally.

### Floating and docking

- The reader is always on top, so it stays visible over other windows.
- Drag it near the left or right edge of the current display to snap it into place. The docked edge and window size are restored on the next launch.
- When the pointer leaves a docked window, it collapses to a thin strip after a moment. Move the pointer to the strip to reveal it, or press the global shortcut.
- Press `⌥⇧R` anywhere to show or hide the reader. Change the shortcut in **Library → ••• → 隐藏 / 恢复阅读窗**.

### OCR

1. Open a scanned PDF from the library.
2. Choose **更多 → OCR 语言**, then **识别当前页** or **识别整本**.
3. When recognition finishes, the page keeps its original layout and gains selectable text. Choose **重排文字** to read the extracted text in a clean, reflowed view.

<p align="center">
  <img src="docs/assets/readme/ocr-reflow.png" width="360" alt="OCR reflow view" />
</p>

<p align="center"><sub>OCR reflow view of a scanned page</sub></p>

OCR results are cached per book, page and language, and are included in document search.

### Keyboard shortcuts

| Action | Where | Shortcut |
| --- | --- | --- |
| Show or hide the reader | Anywhere | `⌥⇧R` (configurable) |
| Open the selected book | Library | `Enter` or `Space` |
| Open the book context menu | Library | Right-click or `Shift+F10` |
| Submit a search | Reader search | `Enter` |

### Preferences

- **Theme** — dark or light, from the library toolbar.
- **EPUB font** — the book's own font or the system font.
- **EPUB line spacing** — the book's setting or 1.2–2.0.
- **EPUB text color and background** — four shades each, in dark mode.
- **Zoom** — 50–250%; PDF zoom is saved per book.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/assets/readme/reader-pdf-body.png" alt="PDF reader with selectable text" /></td>
    <td width="50%"><img src="docs/assets/readme/reader-epub.png" alt="EPUB reader with reflowable text" /></td>
  </tr>
  <tr>
    <td align="center"><sub>PDF · selectable text, outline and progress</sub></td>
    <td align="center"><sub>EPUB · reflows to the window width</sub></td>
  </tr>
</table>

## Data and privacy

- Books are **referenced in place** — PageDock never copies or uploads them.
- OCR runs locally with Apple Vision.
- There is no account, no analytics and no telemetry. The only network request is the GitHub update check.
- Data lives in `~/Library/Application Support/page-dock/`: the library database, reading positions, OCR cache and settings.
- Removing a book deletes its reading progress, OCR cache and EPUB index, but never the original file.

## FAQ

<details>
<summary>macOS says PageDock cannot be opened</summary>

PageDock is not notarized. Open **System Settings → Privacy & Security**, scroll to the PageDock message, and click **Open Anyway**. You only need to do this once.

</details>

<details>
<summary>The global shortcut does not work</summary>

Another app may own `⌥⇧R`. Open the library, click **•••**, and set a different shortcut under **隐藏 / 恢复阅读窗**.

</details>

<details>
<summary>A book shows as missing</summary>

The file was moved or renamed. Click the row and choose its new location. PageDock keeps the reading progress and OCR cache.

</details>

<details>
<summary>Where is my data stored?</summary>

In `~/Library/Application Support/page-dock/`. The folder contains `page-dock.db` (library, progress and OCR cache), `settings.json` (preferences and shortcut) and `page-dock-window.json` (window state).

</details>

<details>
<summary>How do I uninstall PageDock?</summary>

Move PageDock to the Trash. To remove the library, reading positions and OCR cache as well, delete `~/Library/Application Support/page-dock/`.

</details>

<details>
<summary>Does PageDock work on Intel Macs?</summary>

Not yet. The current build targets Apple Silicon (`arm64`).

</details>

<details>
<summary>Can it open DRM-protected EPUB or password-protected PDF?</summary>

No. DRM-protected EPUB, password-protected PDF and fixed-layout EPUB are not supported.

</details>

## Development

PageDock is built with Electron, React, TypeScript, PDF.js, epubjs and a Swift OCR helper.

**Requirements:** macOS 13+ on Apple Silicon, Node.js 22.12+, pnpm 11.7.0 and Xcode Command Line Tools.

```sh
pnpm install
pnpm run dev
```

See [docs/development.md](docs/development.md) for packaging, signing, updates and test builds, and [docs/technical-plan.md](docs/technical-plan.md) for the architecture.

Issues and pull requests are welcome. For larger changes, please open an issue first. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Not yet supported

- Windows and Linux
- Intel Macs
- DRM-protected EPUB and password-protected PDF
- Fixed-layout EPUB
- Cloud sync, annotations and highlights

## License

[MIT](LICENSE) © 2026 nmsn

Third-party software and licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
