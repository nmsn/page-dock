# PageDock

A compact, always-on-top PDF and EPUB reader for macOS.

The first milestone targets Apple Silicon and local development. The initial reader uses PDF.js for PDF and epubjs for reflowable EPUB; see [the technical plan](docs/technical-plan.md) and [ADR-001](docs/decisions/001-rendering-engine.md).

## Requirements

- macOS on Apple Silicon
- Node.js 22.12 or newer
- pnpm 11.7.0 (pinned in `package.json`)
- Xcode Command Line Tools (Swift compiler, to build the Vision OCR helper)

## Development

```sh
pnpm install
pnpm run dev
```

`pnpm run dev` builds the OCR helper, starts Vite on an available loopback port, and passes that address to Electron. Quit PageDock or press `Ctrl+C` to stop the development session.

The library imports PDF/EPUB files directly or by recursively scanning selected folders. Scanning the same path updates the existing entry and keeps its progress. Refreshing the library checks the source files of existing entries and marks missing files for re-linking. Right-click a book to remove it along with its progress, OCR results, and EPUB index. Its original file stays in place and can be imported again.

The current development app has a local library window and a separate resizable, always-on-top reader. PDF pages use width fitting and a selectable text layer; EPUB content reflows and scrolls. Drag the reader near a display corner to snap it; size and corner are saved. Reading position is saved for books in the local library, and the reader toolbar can jump through EPUB navigation and PDF outline entries. `Option+Shift+R` is the default global visibility shortcut; change it in the library window. Search covers native PDF text and EPUB chapters. For library PDFs, run local Apple Vision OCR on the current page or the whole book; recognition is sequential and cancellable, with cached results, selectable text on the original page, search integration, and a reflow view.

## Packaging and updates

```sh
pnpm run dist                               # signed app, zip and update files in release/
GH_TOKEN=$(gh auth token) pnpm run release   # the same build, uploaded to a GitHub Release draft
```

- **Signing.** Each build is signed with the self-signed identity `PageDock Code Signing` from the login keychain. macOS only installs an update that carries the same signature as the running app, so this certificate is what makes in-app updates work without an Apple Developer account. Back up `~/.page-dock/signing/PageDock-Code-Signing.p12` and its password (stored in the login keychain: `security find-generic-password -s "PageDock Code Signing" -a pagedock -w`): without them, apps that are already installed cannot update. To set up a new machine, import the `.p12` into the login keychain with `security import <file> -T /usr/bin/codesign`, then trust it with `security add-trusted-cert -r trustRoot -p codeSign ~/.page-dock/signing/PageDock-Code-Signing.cert.pem`.
- **First launch on another Mac.** The app is not notarized, so Gatekeeper blocks its first launch: open System Settings → Privacy & Security and click "Open Anyway".
- **Releasing.** Bump `version` in `package.json`, commit, push, and run `pnpm run release`. It uploads the build to a draft GitHub Release for the tag `v<version>`; publish the draft (on GitHub, or `gh release edit v<version> --draft=false`) before installed apps can see it. The app checks for updates 15 seconds after launch and every 4 hours, downloads in the background, and installs when the user clicks "重启更新" or quits.
- **Data.** The packaged app and `pnpm run dev` share the library and global shortcut in `~/Library/Application Support/page-dock`. Each keeps its own appearance and EPUB preferences in `settings.json`. On the first launch after upgrading, existing preferences are imported from the corresponding browser storage.
- **Developer ID later.** To switch to an Apple Developer ID, change `mac.identity`, remove `timestamp: none`, and add the notarization options in `electron-builder.yml`.

See [ADR-002](docs/decisions/002-self-signed-updates.md) for why updates work this way and what was verified.

### Local test installers

Run `pnpm run dist:test` to build a signed Apple Silicon DMG in `release/test/`. Drag `PageDock Test.app` into Applications and eject the disk image. The test app has its own bundle ID (`com.nmsn.pagedock.test`) and disables release updates.

On first launch, the test app creates `~/Library/Application Support/page-dock-test` for its library, settings, reading positions, and Chromium data. It references imported books at their original locations. To start a fresh test, quit PageDock Test and move that folder to the Trash. To uninstall, also move `PageDock Test.app` to the Trash. macOS may retain its own cache or launch records.

## License

No project license has been selected yet. Do not assume that this repository grants reuse rights until a license is added.
