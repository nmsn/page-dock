# Development

PageDock is an Electron + React + TypeScript desktop app for macOS. PDF rendering uses PDF.js, EPUB rendering uses epubjs, and local OCR uses a Swift helper built on Apple Vision.

## Requirements

- macOS 13 or later on Apple Silicon
- Node.js 22.12 or newer
- pnpm 11.7.0 (pinned in `package.json`)
- Xcode Command Line Tools (Swift compiler, to build the Vision OCR helper)

## Run the development app

```sh
pnpm install
pnpm run dev
```

`pnpm run dev` builds the OCR helper, starts Vite on an available loopback port, and passes that address to Electron. Quit PageDock or press `Ctrl+C` to stop the development session.

## Project layout

| Path | Purpose |
| --- | --- |
| `electron/` | Main process: window, library database, settings, updater and IPC |
| `src/` | React renderer: library and reader views |
| `native/vision-ocr/` | Swift OCR helper built on Apple Vision |
| `assets/` | App icon sources |
| `docs/` | Technical plan, ADRs, UI specs and README assets |
| `scripts/` | Development launcher, icon builder and third-party notices generator |

## Library behavior

The library imports PDF/EPUB files directly or by recursively scanning selected folders. Scanning the same path updates the existing entry and keeps its progress. Refreshing the library checks the source files of existing entries and marks missing files for re-linking. Right-click a book to remove it along with its progress, OCR results, and EPUB index. Its original file stays in place and can be imported again.

The app uses one window with a library view and a reader view. The reader is resizable and always on top; the library is a normal window. PDF pages use width fitting and a selectable text layer; EPUB content reflows and scrolls. Drag the reader near the left or right edge of the display to snap it; size and docked edge are saved. Reading position is saved for books in the local library, and the reader toolbar can jump through EPUB navigation and PDF outline entries. `Option+Shift+R` is the default global visibility shortcut; change it in the library window. Search covers native PDF text, OCR text and EPUB chapters. For library PDFs, run local Apple Vision OCR on the current page or the whole book; recognition is sequential and cancellable, with cached results, selectable text on the original page, search integration, and a reflow view.

## Packaging and updates

### Branch and release workflow

- `main` is the default branch and stays ready to release. Start short-lived `feat/*`, `fix/*`, or `chore/*` branches from `main` and merge through a pull request after the macOS build check passes. This project does not use a long-lived `develop` branch.
- Bump the version in `package.json` on a pull request to `main`. After it is merged and pushed, run `pnpm run release` from a clean local `main` that matches `origin/main`.
- The release script refuses non-`main` branches, dirty worktrees, commits not pushed to `origin/main`, and version tags that point to another commit. It creates the release tag at the exact commit used for the build.

```sh
pnpm run dist                               # signed app, zip and update files in release/
pnpm run release                             # the same build, published as a GitHub Release
```

- **Signing.** Each build is signed with the self-signed identity `PageDock Code Signing` from the login keychain. macOS only installs an update that carries the same signature as the running app, so this certificate is what makes in-app updates work without an Apple Developer account. Back up `~/.page-dock/signing/PageDock-Code-Signing.p12` and its password (stored in the login keychain): without them, apps that are already installed cannot update. To set up a new machine, import the `.p12` into the login keychain with `security import <file> -T /usr/bin/codesign`, then trust it with `security add-trusted-cert -r trustRoot -p codeSign ~/.page-dock/signing/PageDock-Code-Signing.cert.pem`.
- **Third-party notices.** `pnpm run notices` regenerates `THIRD-PARTY-NOTICES.md` from production dependencies. The file ships inside the app and is available from **Help → Open Source Notices**.
- **First launch on another Mac.** The app is not notarized, so Gatekeeper blocks its first launch: open System Settings → Privacy & Security and click "Open Anyway".
- **Releasing.** Run `pnpm run release` on `main` with `gh` authenticated and the `PageDock Code Signing` identity available in the login keychain. It creates a published GitHub Release for the tag `v<version>` with the zip, blockmap, and `latest-mac.yml`; installed apps can see it immediately. The script verifies that the version matches the update feed, the build commit matches `origin/main`, every asset is attached, and the release is not a draft. The app checks for updates 15 seconds after launch and every 4 hours, downloads in the background, and installs when the user clicks "重启更新" or quits.
- **Data.** The packaged app and `pnpm run dev` share the library and global shortcut in `~/Library/Application Support/page-dock`. Each keeps its own appearance and EPUB preferences in `settings.json`. On the first launch after upgrading, existing preferences are imported from the corresponding browser storage.
- **Developer ID later.** To switch to an Apple Developer ID, change `mac.identity`, remove `timestamp: none`, and add the notarization options in `electron-builder.yml`.

See [ADR-002](decisions/002-self-signed-updates.md) for why updates work this way and what was verified.

### Local test installers

Run `pnpm run dist:test` to build a signed Apple Silicon DMG in `release/test/`. Drag `PageDock Test.app` into Applications and eject the disk image. The test app has its own bundle ID (`com.nmsn.pagedock.test`) and disables release updates.

On first launch, the test app creates `~/Library/Application Support/page-dock-test` for its library, settings, reading positions, and Chromium data. It references imported books at their original locations. To start a fresh test, quit PageDock Test and move that folder to the Trash. To uninstall, also move `PageDock Test.app` to the Trash. macOS may retain its own cache or launch records.

## Architecture references

- [Technical plan](technical-plan.md)
- [ADR-001: Rendering engine](decisions/001-rendering-engine.md)
- [ADR-002: Self-signed updates](decisions/002-self-signed-updates.md)
- [UI specification](ui-dark-theme-spec.md)
