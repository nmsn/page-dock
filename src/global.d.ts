interface PageDockAppInfo {
  name: string;
  version: string;
  platform: "darwin" | "win32" | "linux";
  arch: string;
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
  books: PageDockBook[];
  roots: { path: string; addedAt: number }[];
}

interface PageDockLibraryResult {
  books: PageDockBook[];
  addedOrUpdated?: number;
  scannedFiles?: number;
  unavailableRoots?: number;
}

type PageDockReaderLocator =
  | { format: "pdf"; page: number; offset?: number; zoom?: number }
  | { format: "epub"; cfi: string; href?: string; fraction?: number };

interface PageDockBookPayload {
  book: PageDockBook;
  data: Uint8Array | null;
  locator: PageDockReaderLocator | null;
}

interface Window {
  pageDock: {
    getAppInfo: () => Promise<PageDockAppInfo>;
    toggleVisibility: () => Promise<void>;
    getLibraryState: () => Promise<PageDockLibraryState>;
    chooseFiles: () => Promise<PageDockLibraryResult>;
    chooseFolders: () => Promise<PageDockLibraryResult>;
    refreshLibrary: () => Promise<PageDockLibraryResult>;
    relocateBook: (bookId: string) => Promise<{ books: PageDockBook[] }>;
    openBook: (bookId: string) => Promise<void>;
    showLibrary: () => Promise<void>;
    getCurrentBook: () => Promise<PageDockBookPayload | null>;
    loadBook: (bookId: string) => Promise<PageDockBookPayload | null>;
    savePosition: (bookId: string, locator: PageDockReaderLocator) => Promise<void>;
    onBookOpen: (callback: (bookId: string) => void) => () => void;
  };
}
