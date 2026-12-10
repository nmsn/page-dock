interface PageDockAppInfo {
  name: string;
  version: string;
  platform: "darwin" | "win32" | "linux";
  arch: string;
  toggleShortcut: string;
}

interface PageDockBook {
  id: string;
  path: string;
  rootPath: string | null;
  format: "PDF" | "EPUB";
  title: string;
  size: number;
  modifiedAt: number;
  availability: "available" | "missing";
  addedAt: number;
  lastReadAt: number | null;
}

interface PageDockLibraryState {
  books: PageDockLibraryBook[];
  roots: { path: string; addedAt: number }[];
}

interface PageDockLibraryBook extends PageDockBook {
  readingProgress: { format: "pdf"; page: number; totalPages?: number } | { format: "epub"; fraction: number } | null;
}

interface PageDockLibraryResult {
  books: PageDockLibraryBook[];
  canceled?: boolean;
  addedOrUpdated?: number;
  scannedFiles?: number;
  checkedFiles?: number;
  missingFiles?: number;
  unavailableFiles?: number;
  unavailableRoots?: number;
}

type PageDockReaderLocator =
  | { format: "pdf"; page: number; totalPages?: number; offset?: number; zoom?: number }
  | { format: "epub"; cfi: string; href?: string; fraction?: number };

interface PageDockBookPayload {
  book: PageDockBook;
  data: Uint8Array | null;
  locator: PageDockReaderLocator | null;
}

type PageDockOcrLanguage = "zh-Hans" | "en-US" | "mixed";

interface PageDockOcrLine {
  text: string;
  confidence: number;
  boundingBox: { x: number; y: number; width: number; height: number };
}

interface PageDockOcrPage {
  text: string;
  lines: PageDockOcrLine[];
  cached: boolean;
}

type PageDockOcrResponse = PageDockOcrPage | { needsImage: true };

interface PageDockShortcutResult {
  ok: boolean;
  shortcut: string;
  error?: string;
}

interface PageDockPreferences {
  theme: "dark" | "light";
  epubZoom: number;
  epubLineSpacing: "book" | "1.2" | "1.4" | "1.6" | "1.8" | "2";
  epubTextColor: "#E7E7E7" | "#DFDFDF" | "#D8D8DC" | "#D0D1D6";
  epubBackgroundColor: "#0c0d10" | "#111216" | "#18191b" | "#202124";
  epubFontChoice: "book" | "system";
}

type PageDockUpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "downloading"; version: string; percent: number }
  | { status: "downloaded"; version: string }
  | { status: "up-to-date"; version: string }
  | { status: "error"; message: string }
  | { status: "unavailable"; reason: "development" | "test-build" };

interface Window {
  pageDock: {
    getAppInfo: () => Promise<PageDockAppInfo>;
    getPreferences: () => Promise<PageDockPreferences>;
    updatePreferences: (patch: Partial<PageDockPreferences>) => Promise<void>;
    setToggleShortcut: (accelerator: string) => Promise<PageDockShortcutResult>;
    toggleVisibility: () => Promise<void>;
    edgePointerEnter: () => void;
    edgePointerLeave: () => void;
    getLibraryState: () => Promise<PageDockLibraryState>;
    chooseFiles: () => Promise<PageDockLibraryResult>;
    chooseFolders: () => Promise<PageDockLibraryResult>;
    refreshLibrary: () => Promise<PageDockLibraryResult>;
    relocateBook: (bookId: string) => Promise<PageDockLibraryResult>;
    showBookMenu: (bookId: string) => Promise<void>;
    onBookRemoved: (callback: () => void) => () => void;
    openBook: (bookId: string) => Promise<void>;
    showLibrary: () => Promise<void>;
    getCurrentBook: () => Promise<PageDockBookPayload | null>;
    savePosition: (bookId: string, locator: PageDockReaderLocator) => Promise<void>;
    getEpubLocations: (bookId: string, fileVersion: string) => Promise<string | null>;
    saveEpubLocations: (bookId: string, fileVersion: string, locations: string) => Promise<void>;
    runOcr: (request: { bookId: string; page: number; language: PageDockOcrLanguage; imageData?: Uint8Array }) => Promise<PageDockOcrResponse>;
    onViewChange: (callback: (view: "library" | "reader") => void) => () => void;
    getUpdateState: () => Promise<PageDockUpdateState>;
    checkForUpdates: () => Promise<PageDockUpdateState>;
    installUpdate: () => Promise<void>;
    onUpdateState: (callback: (state: PageDockUpdateState) => void) => () => void;
  };
}
