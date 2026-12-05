# PageDock

A compact, always-on-top PDF and EPUB reader for macOS.

The first milestone targets Apple Silicon and local development. The initial reader uses PDF.js for PDF and epubjs for reflowable EPUB; see [the technical plan](docs/technical-plan.md) and [ADR-001](docs/decisions/001-rendering-engine.md).

## Requirements

- macOS on Apple Silicon
- Node.js 22.12 or newer
- npm
- Xcode Command Line Tools (Swift compiler, to build the Vision OCR helper)

## Development

```sh
npm install
npm run dev
```

The current development app has a local library window and a separate resizable, always-on-top reader. Add PDF/EPUB files directly or recursively scan folders and refresh them manually; missing files can be re-linked. PDF pages use width fitting and a selectable text layer; EPUB content reflows and scrolls. Drag the reader near a display corner to snap it; size and corner are saved. Reading position is saved for books in the local library, and the reader toolbar can jump through EPUB navigation and PDF outline entries. `Option+Shift+R` is the default global visibility shortcut; change it in the library window. Search covers native PDF text and EPUB chapters. For library PDFs, run local Apple Vision OCR on the current page or the whole book; recognition is sequential and cancellable, with cached results, selectable text on the original page, search integration, and a reflow view.

## License

No project license has been selected yet. Do not assume that this repository grants reuse rights until a license is added.
