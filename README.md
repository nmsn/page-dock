# PageDock

A compact, always-on-top PDF and EPUB reader for macOS.

The first milestone targets Apple Silicon and local development. The initial reader uses PDF.js for PDF and epubjs for reflowable EPUB; see [the technical plan](docs/technical-plan.md) and [ADR-001](docs/decisions/001-rendering-engine.md).

## Requirements

- macOS on Apple Silicon
- Node.js 22.12 or newer
- npm

## Development

```sh
npm install
npm run dev
```

The current development app opens local PDF and EPUB files in a resizable, always-on-top window. PDF pages use width fitting and a selectable text layer; EPUB content reflows and scrolls. `Option+Shift+R` toggles visibility. Corner snapping, directory scanning, saved window and reading positions, TOC/search UI, and OCR are being implemented.

## License

No project license has been selected yet. Do not assume that this repository grants reuse rights until a license is added.
