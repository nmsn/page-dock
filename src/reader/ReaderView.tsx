import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import ePub, { type Book, type Rendition } from "epubjs";
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import ReaderProgressBar from "./ReaderProgressBar";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type OpenDocument = {
  id?: string;
  path?: string;
  name: string;
  format: "PDF" | "EPUB";
  buffer: ArrayBuffer;
  locator?: PageDockReaderLocator | null;
  locationCacheKey?: string;
};

type ReaderNavigationItem = {
  format: "PDF" | "EPUB";
  label: string;
  depth: number;
  target: string | number | unknown[];
};

type EpubNavigationNode = {
  label: string;
  href: string;
  subitems?: EpubNavigationNode[];
};

type PdfOutlineNode = {
  title: string;
  dest: string | unknown[] | null;
  url?: string | null;
  items?: PdfOutlineNode[];
};

const flattenEpubNavigation = (
  items: EpubNavigationNode[],
  depth = 0,
): ReaderNavigationItem[] => items.flatMap((item) => [
  ...(item.href
    ? [{ format: "EPUB" as const, label: item.label || item.href, target: item.href, depth }]
    : []),
  ...flattenEpubNavigation(item.subitems || [], depth + 1),
]);

const flattenPdfOutline = (
  items: PdfOutlineNode[],
  depth = 0,
): ReaderNavigationItem[] => items.flatMap((item) => [
  ...(item.dest
    ? [{ format: "PDF" as const, label: item.title, target: item.dest, depth }]
    : []),
  ...flattenPdfOutline(item.items || [], depth + 1),
]);

type EpubSection = ReturnType<Book["spine"]["get"]>;
type EpubSearchMatch = { cfi: string; excerpt: string };
type EpubLineSpacing = "book" | "1.2" | "1.4" | "1.6" | "1.8" | "2";
type EpubTextColor = "#E7E7E7" | "#DFDFDF" | "#D8D8DC" | "#D0D1D6";
type EpubBackgroundColor = "#0c0d10" | "#111216" | "#18191b" | "#202124";
type EpubFontChoice = "book" | "system";
type EpubRenderedContents = {
  document: Document;
  addClass: (name: string) => void;
  removeClass: (name: string) => void;
};

const EPUB_LINE_SPACINGS: Exclude<EpubLineSpacing, "book">[] = ["1.2", "1.4", "1.6", "1.8", "2"];
const EPUB_TEXT_COLORS: EpubTextColor[] = ["#E7E7E7", "#DFDFDF", "#D8D8DC", "#D0D1D6"];
const EPUB_BACKGROUND_COLORS: { color: EpubBackgroundColor; label: string }[] = [
  { color: "#0c0d10", label: "应用底色" },
  { color: "#111216", label: "EPUB 留白" },
  { color: "#18191b", label: "页面底色" },
  { color: "#202124", label: "PDF 阅读区" },
];
const EPUB_SYSTEM_FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const EPUB_SYSTEM_FONT_CSS = `body.page-dock-system-font, body.page-dock-system-font * { font-family: ${EPUB_SYSTEM_FONT_FAMILY} !important; }`;
const EPUB_ZOOM_STORAGE_KEY = "page-dock:epub-zoom";

const getSavedEpubZoom = () => {
  try {
    const value = Number(localStorage.getItem(EPUB_ZOOM_STORAGE_KEY));
    return Number.isFinite(value) && value > 0
      ? Math.min(2.5, Math.max(0.5, Math.round(value * 10) / 10))
      : 1;
  } catch {
    return 1;
  }
};
const EPUB_LINE_SPACING_CSS = EPUB_LINE_SPACINGS.map((spacing) => {
  const className = `page-dock-line-spacing-${spacing.replace(".", "-")}`;
  return `body.${className}, body.${className} * { line-height: ${spacing} !important; }`;
}).join("\n");

const applyEpubLineSpacing = (contents: EpubRenderedContents, spacing: EpubLineSpacing) => {
  for (const value of EPUB_LINE_SPACINGS) {
    contents.removeClass(`page-dock-line-spacing-${value.replace(".", "-")}`);
  }
  if (spacing !== "book") {
    contents.addClass(`page-dock-line-spacing-${spacing.replace(".", "-")}`);
  }
};

const applyEpubFontChoice = (contents: EpubRenderedContents, choice: EpubFontChoice) => {
  if (choice === "system") contents.addClass("page-dock-system-font");
  else contents.removeClass("page-dock-system-font");
};

// Parts of epubjs's view manager that its published types leave out: the queue it loads
// sections on, the scroll container, its scroll adjustment for a section that changed height,
// and the flag with which it skips a scroll event of its own making.
type EpubManager = {
  q: { enqueue: (task: () => void) => unknown };
  container: HTMLElement;
  counter: (bounds: { heightDelta: number }) => void;
  ignore: boolean;
};

const epubManager = (rendition: Rendition) =>
  (rendition as unknown as { manager: EpubManager }).manager;

// epubjs keeps the text in place when a section above grows or shrinks by scrolling with the
// change. Near the end of the book the browser has already pulled the scroll position back to
// what still fits, and scrolling again on top of that pushes the target section out of view,
// where epubjs drops it as invisible. Measure from the position held before the change instead.
const anchorEpubScroll = (rendition: Rendition) => {
  const manager = epubManager(rendition);
  let positionBeforeChange: number | null = null;
  rendition.on("rendered", (_section: unknown, view: { reframe: (width: number, height: number) => void }) => {
    const reframe = view.reframe.bind(view);
    view.reframe = (width, height) => {
      positionBeforeChange = manager.container.scrollTop;
      reframe(width, height);
      positionBeforeChange = null;
    };
  });
  const scrollWith = manager.counter.bind(manager);
  manager.counter = (bounds) => {
    if (positionBeforeChange === null) return scrollWith(bounds);
    manager.container.scrollTop = positionBeforeChange + bounds.heightDelta;
  };
};

// epubjs's Section.find() only matches inside one text node, so a phrase that an inline tag
// (bold, link, code) splits in two is reported as missing. Match against the chapter's running
// text instead and map every hit back to the nodes it spans.
const searchEpubSection = (section: EpubSection, query: string, limit: number): EpubSearchMatch[] => {
  const needle = query.replace(/\s+/g, "").toLowerCase();
  const root = section.document?.body;
  if (!needle || !root) return [];

  // One entry per searchable character: its text node, the offset inside it, and its place in `text`.
  const nodes: Text[] = [];
  const owners: number[] = [];
  const offsets: number[] = [];
  const textOffsets: number[] = [];
  let text = ""; // Running text with whitespace collapsed, as the chapter reads on screen
  let haystack = ""; // `text` without whitespace and lower-cased
  const walker = section.document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (/^(script|style|noscript|template)$/i.test(node.parentElement?.nodeName ?? "")) continue;
    const value = node.textContent ?? "";
    let pendingSpace = text.length > 0;
    for (let offset = 0; offset < value.length; offset += 1) {
      const character = value[offset];
      if (/\s/.test(character)) {
        pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        text += " ";
        pendingSpace = false;
      }
      const lowered = character.toLowerCase();
      owners.push(nodes.length);
      offsets.push(offset);
      textOffsets.push(text.length);
      text += character;
      // A few characters change length when lower-cased, which would shift every later offset.
      haystack += lowered.length === 1 ? lowered : character;
    }
    nodes.push(node as Text);
  }

  const matches: EpubSearchMatch[] = [];
  let at = haystack.indexOf(needle);
  while (at !== -1 && matches.length < limit) {
    const last = at + needle.length - 1;
    const range = section.document.createRange();
    range.setStart(nodes[owners[at]], offsets[at]);
    range.setEnd(nodes[owners[last]], offsets[last] + 1);
    const contextStart = Math.max(0, textOffsets[at] - 30);
    const contextEnd = Math.min(text.length, textOffsets[last] + 1 + 30);
    matches.push({
      cfi: section.cfiFromRange(range),
      excerpt: `${contextStart ? "…" : ""}${text.slice(contextStart, contextEnd)}${contextEnd < text.length ? "…" : ""}`,
    });
    at = haystack.indexOf(needle, last + 1);
  }
  return matches;
};

const EPUB_LOCATION_CACHE_PREFIX = "page-dock:epub-locations:";

const getEpubLocationCacheKey = (key: string) =>
  `${EPUB_LOCATION_CACHE_PREFIX}${encodeURIComponent(key)}`;

const loadCachedEpubLocations = (book: Book, cacheKey?: string) => {
  if (!cacheKey) return false;
  try {
    const serialized = localStorage.getItem(getEpubLocationCacheKey(cacheKey));
    if (!serialized) return false;
    book.locations.load(serialized);
    return book.locations.length() > 1;
  } catch (cause) {
    console.warn("Could not load cached EPUB locations:", cause);
    try {
      localStorage.removeItem(getEpubLocationCacheKey(cacheKey));
    } catch {
      // Ignore storage failures; location generation can still recover the index.
    }
    return false;
  }
};

const saveCachedEpubLocations = (book: Book, cacheKey?: string) => {
  if (!cacheKey || book.locations.length() <= 1) return;
  try {
    localStorage.setItem(
      getEpubLocationCacheKey(cacheKey),
      book.locations.save(),
    );
  } catch (cause) {
    // A very large location map can exceed localStorage. Progress still works for this session.
    console.warn("Could not cache EPUB locations:", cause);
  }
};

const clampEpubProgress = (value: number) => Math.min(1, Math.max(0, value));

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (cause) => {
        clearTimeout(timer);
        reject(cause);
      },
    );
  });
}

// locations.generate() uses an internal queue which stops advancing when one malformed
// XHTML section rejects. Process sections ourselves so a bad chapter is skipped instead of
// leaving the reader's progress indicator pending forever.
const generateEpubLocationsSafely = async (book: Book, chars: number) => {
  const locationsApi = book.locations as unknown as { break: number };
  locationsApi.break = chars;
  const sections: EpubSection[] = [];
  book.spine.each((section: EpubSection) => {
    if (section.linear) sections.push(section);
  });
  const locations: string[] = [];
  let skipped = 0;
  for (const section of sections) {
    try {
      const generated = await withTimeout(
        book.locations.process(section),
        5000,
        `EPUB location generation timed out at ${section.href}`,
      );
      locations.push(...generated);
    } catch (cause) {
      skipped += 1;
      console.warn(`Could not process EPUB location section ${section.href}:`, cause);
      section.unload();
    }
  }
  if (locations.length === 0) {
    throw new Error("EPUB contains no usable text locations.");
  }
  book.locations.load(JSON.stringify(locations));
  return { count: locations.length, skipped };
};

export default function ReaderView({ isDarkMode }: { isDarkMode: boolean }) {
  const [document, setDocument] = useState<OpenDocument | null>(null);
  const [activePopover, setActivePopover] = useState<"toc" | "search" | "more" | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [epubLineSpacing, setEpubLineSpacing] = useState<EpubLineSpacing>(() => {
    try {
      const value = localStorage.getItem("page-dock:epub-line-spacing");
      return value && (EPUB_LINE_SPACINGS as string[]).includes(value) ? value as EpubLineSpacing : "book";
    } catch {
      return "book";
    }
  });
  const [epubTextColor, setEpubTextColor] = useState<EpubTextColor>(() => {
    try {
      const value = localStorage.getItem("page-dock:epub-text-color");
      return EPUB_TEXT_COLORS.includes(value as EpubTextColor) ? value as EpubTextColor : "#E7E7E7";
    } catch {
      return "#E7E7E7";
    }
  });
  const [epubBackgroundColor, setEpubBackgroundColor] = useState<EpubBackgroundColor>(() => {
    try {
      const value = localStorage.getItem("page-dock:epub-background-color");
      return EPUB_BACKGROUND_COLORS.some((option) => option.color === value)
        ? value as EpubBackgroundColor
        : "#18191b";
    } catch {
      return "#18191b";
    }
  });
  const [epubFontChoice, setEpubFontChoice] = useState<EpubFontChoice>(() => {
    try {
      return localStorage.getItem("page-dock:epub-font-choice") === "system" ? "system" : "book";
    } catch {
      return "book";
    }
  });
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [navigationItems, setNavigationItems] = useState<ReaderNavigationItem[]>([]);
  const [navigationRequest, setNavigationRequest] = useState<ReaderNavigationItem | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [submittedSearchQuery, setSubmittedSearchQuery] = useState("");
  const [searchRequestId, setSearchRequestId] = useState(0);
  const [searchResults, setSearchResults] = useState<ReaderNavigationItem[]>([]);
  const [searchStatus, setSearchStatus] = useState("");
  const [ocrLanguage, setOcrLanguage] = useState<PageDockOcrLanguage>("zh-Hans");
  const [ocrRequestId, setOcrRequestId] = useState(0);
  const [ocrAllPages, setOcrAllPages] = useState(false);
  const [currentPdfPage, setCurrentPdfPage] = useState(1);
  const [ocrRequestPage, setOcrRequestPage] = useState(1);
  const [isOcrRunning, setIsOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState("");
  const [ocrPages, setOcrPages] = useState<Record<number, PageDockOcrPage>>({});
  const [pdfViewMode, setPdfViewMode] = useState<"page" | "reflow">("page");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingPositionRef = useRef<{
    bookId: string;
    locator: PageDockReaderLocator;
  } | null>(null);
  const positionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queuePositionSave = useCallback((locator: PageDockReaderLocator) => {
    const bookId = document?.id;
    if (!bookId) return;
    pendingPositionRef.current = { bookId, locator };
    if (positionTimerRef.current) clearTimeout(positionTimerRef.current);
    positionTimerRef.current = setTimeout(() => {
      const pending = pendingPositionRef.current;
      pendingPositionRef.current = null;
      positionTimerRef.current = null;
      if (pending) {
        void window.pageDock.savePosition(pending.bookId, pending.locator).catch((cause: unknown) => {
          console.error("Could not save reading position:", cause);
        });
      }
    }, 350);
  }, [document?.id]);

  const handleNavigationItems = useCallback((items: ReaderNavigationItem[]) => {
    setNavigationItems(items);
  }, []);

  const handleSearchResults = useCallback((items: ReaderNavigationItem[]) => {
    setSearchResults(items);
    setSearchStatus(items.length ? `找到 ${items.length} 项` : "未找到匹配项");
  }, []);

  const handleOcrPage = useCallback((page: number, result: PageDockOcrPage) => {
    setOcrPages((current) => ({ ...current, [page]: result }));
    setOcrProgress(`第 ${page} 页识别完成${result.cached ? "（缓存）" : ""}`);
  }, []);

  const handleOcrProgress = useCallback((page: number, total: number) => {
    setOcrProgress(`正在识别 ${page}/${total} 页…`);
  }, []);

  const handleOcrComplete = useCallback(() => {
    setIsOcrRunning(false);
    setOcrProgress("OCR 识别完成");
  }, []);

  const startOcr = (allPages = false) => {
    if (!document?.id || document.format !== "PDF" || isOcrRunning) return;
    setIsOcrRunning(true);
    setOcrAllPages(allPages);
    setOcrRequestPage(currentPdfPage);
    setOcrProgress(allPages ? "正在准备整本 OCR…" : `正在识别第 ${currentPdfPage} 页…`);
    setOcrRequestId((current) => current + 1);
  };

  const cancelOcr = () => {
    setOcrRequestId(0);
    setIsOcrRunning(false);
    setOcrProgress("已请求取消；正在运行的当前页会结束后停止。");
  };

  const handleOcrError = useCallback((message: string) => {
    setIsOcrRunning(false);
    setOcrProgress("");
    setError(message);
  }, []);

  const handleNavigationRequest = (event: ChangeEvent<HTMLSelectElement>) => {
    if (!event.target.value) return;
    const item = navigationItems[Number(event.target.value)];
    if (item) setNavigationRequest(item);
  };

  const handleSearchResultRequest = (event: ChangeEvent<HTMLSelectElement>) => {
    if (!event.target.value) return;
    const item = searchResults[Number(event.target.value)];
    if (item) setNavigationRequest(item);
  };

  const runSearch = () => {
    const query = searchQuery.trim();
    if (!query) return;
    setSubmittedSearchQuery(query);
    setSearchResults([]);
    setSearchStatus("正在搜索…");
    setSearchRequestId((current) => current + 1);
  };

  useEffect(() => () => {
    if (positionTimerRef.current) clearTimeout(positionTimerRef.current);
    const pending = pendingPositionRef.current;
    if (pending) {
      void window.pageDock.savePosition(pending.bookId, pending.locator).catch((cause: unknown) => {
        console.error("Could not save reading position:", cause);
      });
    }
  }, []);

  useEffect(() => {
    let isActive = true;
    const loadLibraryBook = async () => {
      setIsLoading(true);
      setError("");
      try {
        const payload = await window.pageDock.getCurrentBook();
        if (!isActive || !payload) return;
        if (!payload.data) {
          setDocument(null);
          setError(`无法读取文件：${payload.book.title}`);
          return;
        }
        const data = payload.data;
        setNavigationItems([]);
        setNavigationRequest(null);
        setActivePopover(null);
        setPdfPageCount(0);
        setSearchQuery("");
        setSubmittedSearchQuery("");
        setSearchResults([]);
        setSearchStatus("");
        setOcrPages({});
        setPdfViewMode("page");
        setCurrentPdfPage(1);
        setOcrRequestPage(1);
        setOcrRequestId(0);
        setOcrAllPages(false);
        setIsOcrRunning(false);
        setOcrProgress("");
        setDocument({
          id: payload.book.id,
          path: payload.book.path,
          name: payload.book.title,
          format: payload.book.format,
          buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
          locator: payload.locator,
          locationCacheKey: `library:${payload.book.id}:${payload.book.size}:${payload.book.modifiedAt}`,
        });
        setZoom(payload.book.format === "PDF"
          ? (payload.locator?.format === "pdf" ? payload.locator.zoom ?? 1 : 1)
          : getSavedEpubZoom());
      } catch (cause) {
        if (isActive) setError(cause instanceof Error ? cause.message : "加载书籍失败。");
      } finally {
        if (isActive) setIsLoading(false);
      }
    };

    void loadLibraryBook();
    return () => {
      isActive = false;
    };
  }, []);

  const handleOpenFile = async (file?: File) => {
    if (!file) return;
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    if (extension !== "pdf" && extension !== "epub") {
      setError("目前验证页只接受 PDF 和 EPUB 文件。");
      return;
    }

    setError("");
    setIsLoading(true);
    setZoom(extension === "epub" ? getSavedEpubZoom() : 1);
    try {
      const buffer = await file.arrayBuffer();
      setNavigationItems([]);
      setNavigationRequest(null);
      setActivePopover(null);
      setPdfPageCount(0);
      setSearchQuery("");
      setSubmittedSearchQuery("");
      setSearchResults([]);
      setSearchStatus("");
      setOcrPages({});
      setPdfViewMode("page");
      setCurrentPdfPage(1);
      setOcrRequestPage(1);
      setOcrRequestId(0);
      setOcrAllPages(false);
      setIsOcrRunning(false);
      setOcrProgress("");
      setDocument({
        name: file.name,
        format: extension.toUpperCase() as OpenDocument["format"],
        buffer,
        locationCacheKey: `file:${file.name}:${file.size}:${file.lastModified}`,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取文件失败。");
    } finally {
      setIsLoading(false);
    }
  };

  const handleEpubLineSpacingChange = (value: EpubLineSpacing) => {
    setEpubLineSpacing(value);
    try {
      localStorage.setItem("page-dock:epub-line-spacing", value);
    } catch {
      // Keep the setting for this session when local storage is unavailable.
    }
  };

  const handleEpubTextColorChange = (value: EpubTextColor) => {
    setEpubTextColor(value);
    try {
      localStorage.setItem("page-dock:epub-text-color", value);
    } catch {
      // Keep the setting for this session when local storage is unavailable.
    }
  };

  const handleEpubBackgroundColorChange = (value: EpubBackgroundColor) => {
    setEpubBackgroundColor(value);
    try {
      localStorage.setItem("page-dock:epub-background-color", value);
    } catch {
      // Keep the setting for this session when local storage is unavailable.
    }
  };


  const handleEpubFontChoiceChange = (value: EpubFontChoice) => {
    setEpubFontChoice(value);
    try {
      localStorage.setItem("page-dock:epub-font-choice", value);
    } catch {
      // Keep the setting for this session when local storage is unavailable.
    }
  };

  const updateZoom = (value: number) => {
    const nextZoom = Math.min(2.5, Math.max(0.5, Math.round(value * 10) / 10));
    setZoom(nextZoom);
    if (document?.format === "EPUB") {
      try {
        localStorage.setItem(EPUB_ZOOM_STORAGE_KEY, String(nextZoom));
      } catch {
        // Keep the setting for this session when local storage is unavailable.
      }
    }
  };

  const adjustZoom = (delta: number) => updateZoom(zoom + delta);

  const togglePopover = (popover: "toc" | "search" | "more") => {
    setActivePopover((current) => current === popover ? null : popover);
  };

  useEffect(() => {
    if (activePopover === "search") searchInputRef.current?.focus();
  }, [activePopover]);

  return (
    <section className="reader-view">
      <input
        ref={fileInputRef}
        className="file-input"
        type="file"
        accept=".pdf,.epub,application/pdf,application/epub+zip"
        onChange={(event) => void handleOpenFile(event.target.files?.[0])}
      />

      <div className="reader-stage">
        {isLoading && <div className="reader-message">正在读取文档…</div>}
        {error && <div className="reader-message error-message">{error}</div>}
        {!document && !isLoading && !error && (
          <div className="reader-message empty-reader">
            <strong>从书库打开一本书</strong>
            <span>或在悬浮工具中选择本地 PDF / EPUB 文件。</span>
          </div>
        )}
        {document?.format === "PDF" && (
          <PdfDocumentView
            key={`${document.name}:pdfjs`}
            document={document}
            zoom={zoom}
            darkMode={isDarkMode}
            onPosition={queuePositionSave}
            onNavigationItems={handleNavigationItems}
            navigationRequest={navigationRequest}
            searchQuery={submittedSearchQuery}
            searchRequestId={searchRequestId}
            onSearchResults={handleSearchResults}
            ocrLanguage={ocrLanguage}
            ocrRequestId={ocrRequestId}
            ocrAllPages={ocrAllPages}
            ocrPage={ocrRequestPage}
            ocrPages={ocrPages}
            viewMode={pdfViewMode}
            onPageCount={setPdfPageCount}
            onOcrPage={handleOcrPage}
            onOcrError={handleOcrError}
            onOcrProgress={handleOcrProgress}
            onOcrComplete={handleOcrComplete}
            onCurrentPage={setCurrentPdfPage}
          />
        )}
        {document?.format === "EPUB" && (
          <EpubDocumentView
            key={`${document.name}:epubjs`}
            document={document}
            zoom={zoom}
            darkMode={isDarkMode}
            lineSpacing={epubLineSpacing}
            textColor={epubTextColor}
            backgroundColor={epubBackgroundColor}
            fontChoice={epubFontChoice}
            onPosition={queuePositionSave}
            onNavigationItems={handleNavigationItems}
            navigationRequest={navigationRequest}
            searchQuery={submittedSearchQuery}
            searchRequestId={searchRequestId}
            onSearchResults={handleSearchResults}
          />
        )}
      </div>

      <div className="reader-edge-shade" aria-hidden="true" />
      <div className="reader-edge-shade bottom" aria-hidden="true" />

      <div className="reader-overlay reader-top-overlay" aria-label="阅读工具">
        <div className="reader-tool-group reader-navigation-group">
          <button
            className="ui-button reader-back-button"
            type="button"
            onClick={() => void window.pageDock.showLibrary()}
            aria-label="返回书库"
          >
            <span className="ui-glyph" aria-hidden="true">←</span><span className="tool-label">书库</span>
          </button>
          <button
            className="ui-button"
            type="button"
            disabled={!navigationItems.length}
            aria-expanded={activePopover === "toc"}
            aria-controls="readerTocPopover"
            onClick={() => togglePopover("toc")}
          >
            <span className="ui-glyph" aria-hidden="true">☷</span><span className="tool-label">目录</span>
          </button>
        </div>
        <div className="reader-tool-group">
          <button
            className={`ui-button ${activePopover === "more" ? "is-active" : ""}`}
            type="button"
            aria-expanded={activePopover === "more"}
            aria-controls="readerMorePopover"
            onClick={() => togglePopover("more")}
          >
            <span className="ui-glyph" aria-hidden="true">•••</span><span className="tool-label">更多</span>
          </button>
          {document && (
            <>
              <span className="ui-toolbar-separator" aria-hidden="true" />
              <div className="reader-zoom-controls" aria-label="缩放控制">
                <button className="ui-button" type="button" aria-label="缩小" onClick={() => adjustZoom(-0.1)}>A−</button>
                <button className="ui-button zoom-value" type="button" onClick={() => updateZoom(1)}>
                  {Math.round(zoom * 100)}%
                </button>
                <button className="ui-button" type="button" aria-label="放大" onClick={() => adjustZoom(0.1)}>A＋</button>
              </div>
            </>
          )}
        </div>
      </div>

      {activePopover === "toc" && navigationItems.length > 0 && (
        <section className="reader-popover reader-toc-popover" id="readerTocPopover" aria-label="目录">
          <p className="popover-title">目录</p>
          <select aria-label="选择章节" value="" onChange={handleNavigationRequest}>
            <option value="">跳转到章节</option>
            {navigationItems.map((item, index) => (
              <option key={`${item.label}-${index}`} value={index}>
                {`${"　".repeat(item.depth)}${item.label}`}
              </option>
            ))}
          </select>
          <div className="reader-navigation-list">
            {navigationItems.slice(0, 6).map((item, index) => (
              <button
                className="popover-row"
                key={`${item.label}-row-${index}`}
                type="button"
                style={{ paddingLeft: `${10 + Math.min(item.depth, 4) * 9}px` }}
                onClick={() => setNavigationRequest(item)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {activePopover === "search" && document && (
        <section className="reader-search-popover" id="readerSearchPopover" aria-label="文档搜索">
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            placeholder="搜索当前文档"
            aria-label="搜索当前文档"
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") runSearch();
            }}
          />
          <button className="ui-button ui-button-primary" type="button" onClick={runSearch} disabled={!searchQuery.trim()}>
            搜索
          </button>
          {(searchStatus || searchResults.length > 0) && (
            <div className="reader-search-results-wrap">
              {searchStatus && <span className="reader-search-status" role="status">{searchStatus}</span>}
              {searchResults.length > 0 && (
                <select className="reader-search-results" aria-label="搜索结果" value="" onChange={handleSearchResultRequest}>
                  <option value="">跳转到结果</option>
                  {searchResults.map((item, index) => (
                    <option key={`${item.label}-${index}`} value={index}>{item.label}</option>
                  ))}
                </select>
              )}
            </div>
          )}
        </section>
      )}

      {activePopover === "more" && (
        <section className="reader-popover reader-more-popover" id="readerMorePopover" aria-label="更多阅读工具">
          <p className="popover-title">阅读工具</p>
          <button className="popover-row" type="button" onClick={() => fileInputRef.current?.click()}>
            <span>打开 PDF / EPUB</span><small>选择本地文件</small>
          </button>
          <button
            className="popover-row"
            type="button"
            disabled={!document}
            onClick={() => setActivePopover("search")}
          >
            <span>搜索当前文档</span><small>⌕</small>
          </button>
          <button className="popover-row" type="button" onClick={() => void window.pageDock.toggleVisibility()}>
            <span>隐藏阅读窗</span><small>全局快捷键</small>
          </button>
          {document?.format === "PDF" && (
            <>
              <div className="popover-divider" />
              <label className="reader-ocr-language" htmlFor="ocrLanguage">OCR 语言</label>
              <select
                id="ocrLanguage"
                value={ocrLanguage}
                onChange={(event) => setOcrLanguage(event.target.value as PageDockOcrLanguage)}
              >
                <option value="zh-Hans">简体中文</option>
                <option value="en-US">English</option>
                <option value="mixed">中英混合</option>
              </select>
              <div className="reader-ocr-actions">
                <button className="ui-button" type="button" onClick={() => startOcr(false)} disabled={!document.id || isOcrRunning}>
                  识别当前页
                </button>
                <button className="ui-button" type="button" onClick={() => startOcr(true)} disabled={!document.id || isOcrRunning}>
                  识别整本
                </button>
                {isOcrRunning && <button className="ui-button" type="button" onClick={cancelOcr}>取消</button>}
              </div>
              {ocrProgress && <p className="reader-ocr-progress" role="status">{ocrProgress}</p>}
              {Object.keys(ocrPages).length > 0 && (
                <button className="popover-row" type="button" onClick={() => setPdfViewMode((mode) => mode === "page" ? "reflow" : "page")}>
                  <span>{pdfViewMode === "page" ? "重排文字" : "返回原页"}</span>
                </button>
              )}
            </>
          )}
          {document?.format === "EPUB" && (
            <>
              <div className="popover-divider" />
              <label className="reader-ocr-language" htmlFor="epubLineSpacing">EPUB 行距</label>
              <select
                id="epubLineSpacing"
                value={epubLineSpacing}
                onChange={(event) => handleEpubLineSpacingChange(event.target.value as EpubLineSpacing)}
              >
                <option value="book">按原书设置</option>
                <option value="1.2">紧凑 · 1.2</option>
                <option value="1.4">标准 · 1.4</option>
                <option value="1.6">舒适 · 1.6</option>
                <option value="1.8">宽松 · 1.8</option>
                <option value="2">宽松 · 2.0</option>
              </select>
              <label className="reader-ocr-language" htmlFor="epubFontChoice">EPUB 字体</label>
              <select
                id="epubFontChoice"
                value={epubFontChoice}
                onChange={(event) => handleEpubFontChoiceChange(event.target.value as EpubFontChoice)}
              >
                <option value="book">原书字体</option>
                <option value="system">系统字体</option>
              </select>
              {isDarkMode && (
                <>
                  <fieldset className="reader-text-color-setting">
                    <legend>字体颜色</legend>
                    <div className="reader-color-swatches" role="group" aria-label="EPUB 字体颜色">
                      {EPUB_TEXT_COLORS.map((color) => (
                        <button
                          className={`reader-color-swatch ${epubTextColor === color ? "is-selected" : ""}`}
                          key={color}
                          type="button"
                          style={{ backgroundColor: color }}
                          aria-label={`字体颜色 ${color}`}
                          aria-pressed={epubTextColor === color}
                          title={color}
                          onClick={() => handleEpubTextColorChange(color)}
                        />
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="reader-text-color-setting">
                    <legend>背景颜色</legend>
                    <div className="reader-background-color-options" role="group" aria-label="EPUB 背景颜色">
                      {EPUB_BACKGROUND_COLORS.map(({ color, label }) => (
                        <button
                          className={`reader-background-color-option ${epubBackgroundColor === color ? "is-selected" : ""}`}
                          key={color}
                          type="button"
                          aria-pressed={epubBackgroundColor === color}
                          title={`${label} · ${color}`}
                          onClick={() => handleEpubBackgroundColorChange(color)}
                        >
                          <span className="reader-background-color-swatch" style={{ backgroundColor: color }} />
                          <span className="reader-background-color-label">
                            <span>{label}</span>
                            <small>{color}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}
            </>
          )}
        </section>
      )}

      {document?.format === "PDF" && (
        <ReaderProgressBar
          leadingLabel={`第 ${currentPdfPage}${pdfPageCount ? ` / ${pdfPageCount}` : ""} 页`}
          progress={pdfPageCount ? (currentPdfPage / pdfPageCount) * 100 : 0}
          trailingLabel={pdfPageCount ? `${Math.round((currentPdfPage / pdfPageCount) * 100)}%` : "PDF"}
          accessibleLabel="PDF 阅读进度"
        />
      )}
    </section>
  );
}

function PdfDocumentView({
  document,
  zoom,
  darkMode,
  onPosition,
  onNavigationItems,
  navigationRequest,
  searchQuery,
  searchRequestId,
  onSearchResults,
  ocrLanguage,
  ocrRequestId,
  ocrAllPages,
  ocrPage,
  ocrPages,
  viewMode,
  onPageCount,
  onOcrPage,
  onOcrError,
  onOcrProgress,
  onOcrComplete,
  onCurrentPage,
}: {
  document: OpenDocument;
  zoom: number;
  darkMode: boolean;
  onPosition: (locator: PageDockReaderLocator) => void;
  onNavigationItems: (items: ReaderNavigationItem[]) => void;
  navigationRequest: ReaderNavigationItem | null;
  searchQuery: string;
  searchRequestId: number;
  onSearchResults: (items: ReaderNavigationItem[]) => void;
  ocrLanguage: PageDockOcrLanguage;
  ocrRequestId: number;
  ocrAllPages: boolean;
  ocrPage: number;
  ocrPages: Record<number, PageDockOcrPage>;
  viewMode: "page" | "reflow";
  onPageCount: (count: number) => void;
  onOcrPage: (page: number, result: PageDockOcrPage) => void;
  onOcrError: (message: string) => void;
  onOcrProgress: (page: number, total: number) => void;
  onOcrComplete: () => void;
  onCurrentPage: (page: number) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [viewportWidth, setViewportWidth] = useState(0);
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const onPositionRef = useRef(onPosition);
  const onNavigationItemsRef = useRef(onNavigationItems);
  const onSearchResultsRef = useRef(onSearchResults);
  const onOcrPageRef = useRef(onOcrPage);
  const onOcrErrorRef = useRef(onOcrError);
  const onOcrProgressRef = useRef(onOcrProgress);
  const onOcrCompleteRef = useRef(onOcrComplete);
  const onCurrentPageRef = useRef(onCurrentPage);
  const onPageCountRef = useRef(onPageCount);
  onPositionRef.current = onPosition;
  onNavigationItemsRef.current = onNavigationItems;
  onSearchResultsRef.current = onSearchResults;
  onOcrPageRef.current = onOcrPage;
  onOcrErrorRef.current = onOcrError;
  onOcrProgressRef.current = onOcrProgress;
  onOcrCompleteRef.current = onOcrComplete;
  onCurrentPageRef.current = onCurrentPage;
  onPageCountRef.current = onPageCount;

  useEffect(() => {
    const task = getDocument({ data: new Uint8Array(document.buffer.slice(0)) });
    let isActive = true;
    task.promise.then(
      (loadedPdf) => {
        if (isActive) {
          setPdf(loadedPdf);
          onPageCountRef.current(loadedPdf.numPages);
        }
      },
      (cause: unknown) => {
        if (isActive) {
          setError(cause instanceof Error ? cause.message : "PDF 解析失败。");
        }
      },
    );
    return () => {
      isActive = false;
      void task.destroy();
    };
  }, [document]);

  useEffect(() => {
    if (!pdf) return;
    let isActive = true;
    pdf.getOutline().then((outline) => {
      if (isActive) {
        onNavigationItemsRef.current(flattenPdfOutline((outline || []) as PdfOutlineNode[]));
      }
    }).catch(() => {
      if (isActive) onNavigationItemsRef.current([]);
    });
    return () => {
      isActive = false;
    };
  }, [pdf]);

  useEffect(() => {
    if (!pdf || ocrRequestId === 0) return;
    const bookId = document.id;
    if (!bookId) {
      onOcrErrorRef.current("请先将 PDF 加入本地书库，再使用 OCR。");
      return;
    }
    let isActive = true;
    let renderTask: ReturnType<PDFPageProxy["render"]> | undefined;
    let canvas: HTMLCanvasElement | undefined;
    const pages = ocrAllPages
      ? Array.from({ length: pdf.numPages }, (_, index) => index + 1)
      : [ocrPage];

    void (async () => {
      for (let index = 0; index < pages.length; index += 1) {
        if (!isActive) return;
        const pageNumber = pages[index];
        onOcrProgressRef.current(index + 1, pages.length);
        const request = { bookId, page: pageNumber, language: ocrLanguage };
        let result = await window.pageDock.runOcr(request);
        if ("needsImage" in result) {
          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(2, 2200 / Math.max(baseViewport.width, baseViewport.height));
          const viewport = page.getViewport({ scale });
          canvas = window.document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          try {
            renderTask = page.render({ canvas, viewport });
            await renderTask.promise;
            if (!isActive) return;
            const blob = await new Promise<Blob>((resolve, reject) => {
              canvas?.toBlob((value) => value ? resolve(value) : reject(new Error("Could not encode OCR image.")), "image/png");
            });
            const imageData = new Uint8Array(await blob.arrayBuffer());
            result = await window.pageDock.runOcr({ ...request, imageData });
          } finally {
            renderTask = undefined;
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
              canvas = undefined;
            }
          }
        }
        if (!isActive) return;
        if ("needsImage" in result) throw new Error("OCR cache miss did not return an image result.");
        onOcrPageRef.current(pageNumber, result);
      }
      if (isActive) onOcrCompleteRef.current();
    })().catch((cause: unknown) => {
      if (isActive) onOcrErrorRef.current(cause instanceof Error ? cause.message : "OCR 识别失败。");
    });
    return () => {
      isActive = false;
      renderTask?.cancel();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [document.id, ocrAllPages, ocrLanguage, ocrPage, ocrRequestId, pdf]);

  useEffect(() => {
    if (!pdf || searchRequestId === 0) return;
    let isActive = true;
    void (async () => {
      const query = searchQuery.trim().toLocaleLowerCase();
      if (!query) {
        onSearchResultsRef.current([]);
        return;
      }
      const results: ReaderNavigationItem[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages && results.length < 100; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const nativeText = content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
        const text = `${nativeText} ${ocrPages[pageNumber]?.text || ""}`;
        const matchIndex = text.toLocaleLowerCase().indexOf(query);
        if (matchIndex >= 0) {
          const excerpt = text.slice(Math.max(0, matchIndex - 32), matchIndex + query.length + 68).replace(/\s+/g, " ").trim();
          results.push({
            format: "PDF",
            label: `P${pageNumber}: ${excerpt}`,
            depth: 0,
            target: pageNumber,
          });
        }
        if (!isActive) return;
      }
      if (isActive) onSearchResultsRef.current(results);
    })().catch((cause: unknown) => {
      if (isActive) {
        console.error("Could not search PDF text:", cause);
        onSearchResultsRef.current([]);
      }
    });
    return () => {
      isActive = false;
    };
  }, [ocrPages, pdf, searchQuery, searchRequestId]);

  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root) return;
    const resizeObserver = new ResizeObserver(([entry]) => {
      setViewportWidth(entry.contentRect.width);
    });
    resizeObserver.observe(root);
    return () => resizeObserver.disconnect();
  }, [pdf]);

  useEffect(() => {
    const locator = document.locator;
    if (!pdf || locator?.format !== "pdf") return;
    const timer = setTimeout(() => {
      const root = scrollRootRef.current;
      const target = root?.querySelector<HTMLElement>(
        `[data-page-number="${locator.page}"]`,
      );
      if (!root || !target) return;
      const rootTop = root.getBoundingClientRect().top;
      const pageTop = target.getBoundingClientRect().top;
      root.scrollTop += pageTop - rootTop - 14 + (locator.offset || 0);
    }, 160);
    return () => clearTimeout(timer);
  }, [document, pdf]);

  useEffect(() => {
    if (!pdf || navigationRequest?.format !== "PDF") return;
    let isActive = true;
    void (async () => {
      let pageNumber: number;
      if (typeof navigationRequest.target === "number") {
        pageNumber = navigationRequest.target;
      } else {
        const destination = typeof navigationRequest.target === "string"
          ? await pdf.getDestination(navigationRequest.target)
          : navigationRequest.target;
        const pageReference = destination?.[0];
        if (pageReference === undefined || pageReference === null) return;
        const pageIndex = typeof pageReference === "number"
          ? pageReference
          : await pdf.getPageIndex(pageReference as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
        pageNumber = pageIndex + 1;
      }
      if (!isActive) return;
      const root = scrollRootRef.current;
      const target = root?.querySelector<HTMLElement>(`[data-page-number="${pageNumber}"]`);
      if (!root || !target) return;
      root.scrollTo({
        top: root.scrollTop + target.getBoundingClientRect().top - root.getBoundingClientRect().top - 14,
        behavior: "smooth",
      });
    })().catch((cause: unknown) => {
      if (isActive) console.error("Could not navigate to PDF outline item:", cause);
    });
    return () => {
      isActive = false;
    };
  }, [navigationRequest, pdf]);

  const handleScroll = () => {
    const root = scrollRootRef.current;
    if (!root) return;
    const anchorTop = root.getBoundingClientRect().top + 14;
    const pages = [...root.querySelectorAll<HTMLElement>("[data-page-number]")];
    const currentPage = pages.find((page) => page.getBoundingClientRect().bottom > anchorTop)
      || pages[pages.length - 1];
    if (!currentPage) return;
    const pageNumber = Number(currentPage.dataset.pageNumber);
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) return;
    onCurrentPageRef.current(pageNumber);
    const offset = Math.max(0, anchorTop - currentPage.getBoundingClientRect().top);
    onPositionRef.current({ format: "pdf", page: pageNumber, offset, zoom });
  };

  if (error) return <div className="reader-message error-message">{error}</div>;
  if (!pdf) return <div className="reader-message">正在解析 PDF…</div>;
  if (viewMode === "reflow") {
    const pages = Object.entries(ocrPages).sort(([pageA], [pageB]) => Number(pageA) - Number(pageB));
    return (
      <div className={`ocr-reflow-root ${darkMode ? "is-dark-mode" : ""}`}>
        {pages.length === 0 ? (
          <div className="reader-message">尚未识别页面。可先识别当前 PDF 页。</div>
        ) : pages.map(([pageNumber, result]) => (
          <article className="ocr-reflow-page" key={pageNumber}>
            <h2>第 {pageNumber} 页</h2>
            <p>{result.text || "未识别到文字。"}</p>
          </article>
        ))}
      </div>
    );
  }

  return (
    <div className={`pdf-scroll-root thin-scrollbar ${darkMode ? "is-dark-mode" : ""}`} ref={scrollRootRef} onScroll={handleScroll}>
      {Array.from({ length: pdf.numPages }, (_, index) => (
        <PdfPage
          key={index + 1}
          pdf={pdf}
          pageNumber={index + 1}
          zoom={zoom}
          scrollRoot={scrollRootRef.current}
          viewportWidth={viewportWidth}
          searchQuery={searchQuery}
          ocrLines={ocrPages[index + 1]?.lines || []}
        />
      ))}
    </div>
  );
}

function PdfPage({
  pdf,
  pageNumber,
  zoom,
  scrollRoot,
  viewportWidth,
  searchQuery,
  ocrLines,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  scrollRoot: HTMLElement | null;
  viewportWidth: number;
  searchQuery: string;
  ocrLines: PageDockOcrLine[];
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [baseWidth, setBaseWidth] = useState(0);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    let isActive = true;
    pdf.getPage(pageNumber).then((loadedPage) => {
      if (!isActive) return;
      const viewport = loadedPage.getViewport({ scale: 1 });
      setBaseWidth(viewport.width);
      setPage(loadedPage);
    });
    return () => {
      isActive = false;
    };
  }, [pageNumber, pdf]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !scrollRoot) return;
    const intersectionObserver = new IntersectionObserver(
      ([entry]) => setIsVisible(entry.isIntersecting),
      { root: scrollRoot, rootMargin: "700px 0px" },
    );
    intersectionObserver.observe(shell);
    return () => intersectionObserver.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const textLayerContainer = textLayerRef.current;
    if (!page || !canvas || !textLayerContainer || !isVisible || !viewportWidth || !baseWidth) return;

    let isActive = true;
    let renderTask: ReturnType<PDFPageProxy["render"]> | undefined;
    let textLayer: TextLayer | undefined;
    const scale = (viewportWidth / baseWidth) * zoom;
    const viewport = page.getViewport({ scale });
    const outputScale = Math.max(1, window.devicePixelRatio || 1);

    canvas.width = Math.ceil(viewport.width * outputScale);
    canvas.height = Math.ceil(viewport.height * outputScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    textLayerContainer.replaceChildren();
    textLayerContainer.style.width = `${viewport.width}px`;
    textLayerContainer.style.height = `${viewport.height}px`;

    renderTask = page.render({
      canvas,
      viewport,
      ...(outputScale === 1
        ? {}
        : { transform: [outputScale, 0, 0, outputScale, 0, 0] }),
    });

    const renderTextLayer = async () => {
      const textContent = await page.getTextContent();
      if (!isActive) return;
      textLayer = new TextLayer({
        textContentSource: textContent,
        container: textLayerContainer,
        viewport,
      });
      await textLayer.render();
      const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
      if (normalizedQuery) {
        for (const span of textLayerContainer.querySelectorAll("span")) {
          if (span.textContent?.toLocaleLowerCase().includes(normalizedQuery)) {
            span.classList.add("pdf-search-match");
          }
        }
      }
    };

    void Promise.all([renderTask.promise, renderTextLayer()]).catch((cause: unknown) => {
      if (isActive && !(cause instanceof Error && cause.name === "RenderingCancelledException")) {
        console.error("PDF page render failed:", cause);
      }
    });

    return () => {
      isActive = false;
      renderTask?.cancel();
      textLayer?.cancel();
      textLayerContainer.replaceChildren();
    };
  }, [baseWidth, isVisible, page, searchQuery, viewportWidth, zoom]);

  return (
    <div className="pdf-page-shell" data-page-number={pageNumber} ref={shellRef}>
      {page && baseWidth > 0 ? (
        <div className="pdf-page-content" style={{ aspectRatio: `${baseWidth} / ${page.getViewport({ scale: 1 }).height}` }}>
          <canvas ref={canvasRef} />
          <div className="textLayer" ref={textLayerRef} />
          {ocrLines.length > 0 && (
            <div className="ocr-text-layer" aria-label={`第 ${pageNumber} 页 OCR 文字`}>
              {ocrLines.map((line, index) => {
                const matchesSearch = searchQuery.trim() && line.text.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase());
                return (
                  <span
                    className={`ocr-text-line ${matchesSearch ? "pdf-search-match" : ""}`}
                    key={`${line.text}-${index}`}
                    style={{
                      left: `${line.boundingBox.x * 100}%`,
                      top: `${(1 - line.boundingBox.y - line.boundingBox.height) * 100}%`,
                      width: `${line.boundingBox.width * 100}%`,
                      height: `${line.boundingBox.height * 100}%`,
                    }}
                  >
                    {line.text}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      ) : <div className="pdf-page-skeleton" />}
    </div>
  );
}

function EpubDocumentView({
  document,
  zoom,
  darkMode,
  lineSpacing,
  textColor,
  backgroundColor,
  fontChoice,
  onPosition,
  onNavigationItems,
  navigationRequest,
  searchQuery,
  searchRequestId,
  onSearchResults,
}: {
  document: OpenDocument;
  zoom: number;
  darkMode: boolean;
  lineSpacing: EpubLineSpacing;
  textColor: EpubTextColor;
  backgroundColor: EpubBackgroundColor;
  fontChoice: EpubFontChoice;
  onPosition: (locator: PageDockReaderLocator) => void;
  onNavigationItems: (items: ReaderNavigationItem[]) => void;
  navigationRequest: ReaderNavigationItem | null;
  searchQuery: string;
  searchRequestId: number;
  onSearchResults: (items: ReaderNavigationItem[]) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const bookRef = useRef<Book | null>(null);
  const searchHighlightRef = useRef<string | null>(null);
  const onPositionRef = useRef(onPosition);
  const onNavigationItemsRef = useRef(onNavigationItems);
  const onSearchResultsRef = useRef(onSearchResults);
  const latestLocationRef = useRef<{ cfi: string; href?: string } | null>(null);
  const darkModeRef = useRef(darkMode);
  const lineSpacingRef = useRef(lineSpacing);
  const textColorRef = useRef(textColor);
  const backgroundColorRef = useRef(backgroundColor);
  const fontChoiceRef = useRef(fontChoice);
  darkModeRef.current = darkMode;
  lineSpacingRef.current = lineSpacing;
  textColorRef.current = textColor;
  backgroundColorRef.current = backgroundColor;
  fontChoiceRef.current = fontChoice;
  onPositionRef.current = onPosition;
  onNavigationItemsRef.current = onNavigationItems;
  onSearchResultsRef.current = onSearchResults;
  const [error, setError] = useState("");
  const [epubProgress, setEpubProgress] = useState<number | null>(
    document.locator?.format === "epub" ? document.locator.fraction ?? null : null,
  );
  const [locationsState, setLocationsState] = useState<"pending" | "ready" | "unavailable">("pending");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let book: Book | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let locationGenerationTimer: ReturnType<typeof setTimeout> | undefined;
    let hasPosition = false;
    let lastSize: { width: number; height: number } | null = null;
    let isActive = true;

    try {
      book = ePub(document.buffer);
      bookRef.current = book;
      void book.loaded.navigation.then((navigation) => {
        if (isActive) onNavigationItemsRef.current(flattenEpubNavigation(navigation.toc));
      }).catch(() => {
        if (isActive) onNavigationItemsRef.current([]);
      });
      // Pixel sizes keep epubjs from resizing on its own window listener: a resize empties every
      // section, and one that lands while a section is still loading stalls its queue for good.
      const rendition = book.renderTo(host, {
        width: host.clientWidth || "100%",
        height: host.clientHeight || "100%",
        manager: "continuous",
        flow: "scrolled",
        spread: "none",
      });
      renditionRef.current = rendition;
      const epubDarkTheme = `body.page-dock-dark, body.page-dock-dark * { color: var(--page-dock-epub-text-color, #E7E7E7) !important; background-color: transparent !important; border-color: #45474b !important; }
         body.page-dock-dark { background: var(--page-dock-epub-background-color, #18191b) !important; }
         body.page-dock-dark a, body.page-dock-dark a * { color: #8ab4f8 !important; }
         body.page-dock-dark img, body.page-dock-dark svg, body.page-dock-dark video, body.page-dock-dark canvas { background-color: transparent !important; }`;
      const epubScrollbarCss = `* { scrollbar-color: auto !important; scrollbar-width: auto !important; }
         ::-webkit-scrollbar { width: 1px; height: 1px; }
         ::-webkit-scrollbar-track { background: transparent; }
         ::-webkit-scrollbar-thumb { border-radius: 999px; background: #30313a; }
         ::-webkit-scrollbar-thumb:hover { background: #4a4c57; }
         body.page-dock-light::-webkit-scrollbar-thumb, body.page-dock-light *::-webkit-scrollbar-thumb { background: #b8b7af; }
         body.page-dock-light::-webkit-scrollbar-thumb:hover, body.page-dock-light *::-webkit-scrollbar-thumb:hover { background: #898a82; }`;
      rendition.themes.registerCss("page-dock-dark", epubDarkTheme);
      rendition.on("rendered", (_section: unknown, view: { contents?: EpubRenderedContents & { addStylesheetCss: (css: string, key: string) => boolean } }) => {
        const contents = view.contents;
        if (!contents) return;
        contents.addStylesheetCss(epubScrollbarCss, "page-dock-scrollbars");
        contents.addStylesheetCss(EPUB_LINE_SPACING_CSS, "page-dock-line-spacing");
        contents.addStylesheetCss(EPUB_SYSTEM_FONT_CSS, "page-dock-system-font");
        applyEpubLineSpacing(contents, lineSpacingRef.current);
        applyEpubFontChoice(contents, fontChoiceRef.current);
        contents.document.body.style.setProperty("--page-dock-epub-text-color", textColorRef.current);
        contents.document.body.style.setProperty("--page-dock-epub-background-color", backgroundColorRef.current);
        if (darkModeRef.current) {
          contents.addStylesheetCss(epubDarkTheme, "page-dock-dark");
          contents.addClass("page-dock-dark");
          contents.removeClass("page-dock-light");
        } else {
          contents.removeClass("page-dock-dark");
          contents.addClass("page-dock-light");
        }
      });
      if (darkMode) rendition.themes.select("page-dock-dark");
      const updateProgressFromCfi = (cfi: string) => {
        const value = book?.locations.percentageFromCfi(cfi);
        if (typeof value !== "number" || !Number.isFinite(value)) return null;
        const nextProgress = clampEpubProgress(value);
        setEpubProgress(nextProgress);
        return nextProgress;
      };
      const handleRelocated = (location: { start: { cfi: string; href?: string; percentage?: number } }) => {
        if (!location?.start?.cfi) return;
        hasPosition = true;
        latestLocationRef.current = {
          cfi: location.start.cfi,
          href: location.start.href,
        };
        const generatedProgress = updateProgressFromCfi(location.start.cfi);
        const progress = generatedProgress ?? (
          typeof location.start.percentage === "number" && Number.isFinite(location.start.percentage)
            ? clampEpubProgress(location.start.percentage)
            : null
        );
        if (progress !== null) setEpubProgress(progress);
        // epubjs skips the first scroll event after positioning, taking it to be its own. When
        // the position did not actually move, no event follows and the skip stays armed: the
        // reader's first scroll is dropped, and one that lands at the end of the loaded sections
        // never brings in the next chapter.
        epubManager(rendition).ignore = false;
        onPositionRef.current({
          format: "epub",
          cfi: location.start.cfi,
          href: location.start.href,
          ...(progress === null ? {} : { fraction: progress }),
        });
      };
      rendition.on("relocated", handleRelocated);
      const locator = document.locator?.format === "epub" ? document.locator.cfi : undefined;
      const reportRenderError = (cause: unknown) => {
        if (isActive) setError(cause instanceof Error ? cause.message : "EPUB 渲染失败。");
      };
      const prepareLocations = async () => {
        const activeBook = book;
        if (!activeBook) return;
        try {
          // rendition.display() has already opened the package and spine. Do not await book.ready
          // here: malformed navigation in some EPUBs can leave that promise unresolved even though
          // the reader itself is usable.
          if (!isActive) return;
          const loadedFromCache = loadCachedEpubLocations(
            activeBook,
            document.locationCacheKey,
          );
          if (!loadedFromCache) {
            const generated = await generateEpubLocationsSafely(activeBook, 1000);
            if (!isActive) return;
            saveCachedEpubLocations(activeBook, document.locationCacheKey);
            if (generated.skipped > 0) {
              console.warn(`Skipped ${generated.skipped} malformed EPUB section(s) while generating progress.`);
            }
          }
          if (!isActive) return;
          setLocationsState("ready");
          const current = latestLocationRef.current || (locator ? { cfi: locator } : null);
          if (!current) return;
          const progress = updateProgressFromCfi(current.cfi);
          if (progress === null) return;
          onPositionRef.current({
            format: "epub",
            cfi: current.cfi,
            href: current.href,
            fraction: progress,
          });
        } catch (cause) {
          if (isActive) {
            setLocationsState("unavailable");
            console.warn("Could not generate EPUB locations:", cause);
          }
        }
      };
      // Sections start filling in above the first position as soon as the book is shown, so the
      // scroll adjustment has to be in place before the first display, not after it.
      void rendition.started.then(() => {
        if (isActive) anchorEpubScroll(rendition);
      });
      void rendition.display(locator).then(() => {
        if (!isActive) return;
        resizeObserver = new ResizeObserver(([entry]) => {
          const { width, height } = entry.contentRect;
          // Observing reports the size the book was just laid out at once up front.
          const isResized = lastSize !== null && (lastSize.width !== width || lastSize.height !== height);
          lastSize = { width, height };
          if (!isResized) return;
          // Wait for a drag to settle, then resize between the manager's own tasks so that no
          // section is still loading when epubjs empties the stage.
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            if (!isActive) return;
            epubManager(rendition).q.enqueue(() => {
              if (!isActive) return;
              rendition.resize(width, height);
              // epubjs brings the sections back only once it has reported a position.
              if (!hasPosition) void rendition.display(locator).catch(reportRenderError);
            });
          }, 150);
        });
        resizeObserver.observe(host);
        // Let the first chapter paint before scanning the whole EPUB for logical locations.
        locationGenerationTimer = setTimeout(() => {
          void prepareLocations();
        }, 0);
      }).catch(reportRenderError);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "EPUB 解析失败。");
    }

    return () => {
      isActive = false;
      clearTimeout(resizeTimer);
      clearTimeout(locationGenerationTimer);
      resizeObserver?.disconnect();
      renditionRef.current?.destroy();
      renditionRef.current = null;
      bookRef.current = null;
      book?.destroy();
      host.replaceChildren();
    };
  }, [document]);

  useEffect(() => {
    if (!bookRef.current || searchRequestId === 0) return;
    const book = bookRef.current;
    let isActive = true;
    void (async () => {
      const query = searchQuery.trim();
      if (!query) {
        onSearchResultsRef.current([]);
        return;
      }
      const sections: EpubSection[] = [];
      book.spine.each((section: EpubSection) => sections.push(section));
      const results: ReaderNavigationItem[] = [];
      for (const section of sections) {
        if (!isActive || results.length >= 100) break;
        try {
          await section.load(book.load.bind(book));
          for (const match of searchEpubSection(section, query, 100 - results.length)) {
            results.push({
              format: "EPUB",
              label: `${section.href}: ${match.excerpt.slice(0, 100)}`,
              depth: 0,
              target: match.cfi,
            });
          }
        } finally {
          section.unload();
        }
      }
      if (isActive) onSearchResultsRef.current(results);
    })().catch((cause: unknown) => {
      if (isActive) {
        console.error("Could not search EPUB text:", cause);
        onSearchResultsRef.current([]);
      }
    });
    return () => {
      isActive = false;
    };
  }, [searchQuery, searchRequestId]);

  useEffect(() => {
    renditionRef.current?.themes.fontSize(`${Math.round(100 * zoom)}%`);
  }, [zoom]);

  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const contents = rendition.getContents() as unknown as EpubRenderedContents[];
    contents.forEach((content) => applyEpubLineSpacing(content, lineSpacing));
  }, [lineSpacing]);

  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const contents = rendition.getContents() as unknown as EpubRenderedContents[];
    contents.forEach((content) => {
      content.document.body.style.setProperty("--page-dock-epub-text-color", textColor);
    });
  }, [textColor]);

  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const contents = rendition.getContents() as unknown as EpubRenderedContents[];
    contents.forEach((content) => {
      content.document.body.style.setProperty("--page-dock-epub-background-color", backgroundColor);
    });
  }, [backgroundColor]);

  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const contents = rendition.getContents() as unknown as EpubRenderedContents[];
    contents.forEach((content) => applyEpubFontChoice(content, fontChoice));
  }, [fontChoice]);

  useEffect(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    rendition.themes.select(darkMode ? "page-dock-dark" : "default");
    const contents = rendition.getContents() as unknown as EpubRenderedContents[];
    contents.forEach((content) => {
      if (darkMode) {
        content.addClass("page-dock-dark");
        content.removeClass("page-dock-light");
      } else {
        content.removeClass("page-dock-dark");
        content.addClass("page-dock-light");
      }
    });
  }, [darkMode]);

  useEffect(() => {
    if (navigationRequest?.format !== "EPUB") return;
    const rendition = renditionRef.current;
    if (!rendition) return;
    const target = String(navigationRequest.target);
    if (searchHighlightRef.current) {
      rendition.annotations.remove(searchHighlightRef.current, "highlight");
      searchHighlightRef.current = null;
    }
    void rendition.display(target).then(() => {
      if (!target.startsWith("epubcfi(")) return;
      rendition.annotations.highlight(
        target,
        {},
        undefined,
        "page-dock-search-highlight",
        { fill: "#f6cc5b", "fill-opacity": "0.45" },
      );
      searchHighlightRef.current = target;
    }).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "无法跳转到章节。");
    });
  }, [navigationRequest]);

  const handleProgressChange = (value: number) => {
    const nextProgress = clampEpubProgress(value / 100);
    setEpubProgress(nextProgress);
    if (locationsState !== "ready") return;
    const book = bookRef.current;
    const rendition = renditionRef.current;
    if (!book || !rendition) return;
    try {
      const cfi = book.locations.cfiFromPercentage(nextProgress);
      void rendition.display(cfi).catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "无法跳转到阅读位置。");
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法跳转到阅读位置。");
    }
  };
  const progressValue = Math.round((epubProgress ?? 0) * 100);
  const progressLabel = locationsState === "pending"
    ? "正在计算整本进度…"
    : locationsState === "unavailable"
      ? "整本进度不可用"
      : `${progressValue}%`;
  const epubPositionLabel = (() => {
    const activeBook = bookRef.current;
    const currentCfi = latestLocationRef.current?.cfi;
    if (locationsState !== "ready" || !activeBook || !currentCfi) return "EPUB";
    const index = activeBook.locations.locationFromCfi(currentCfi) as unknown as number;
    const total = activeBook.locations.length();
    return Number.isFinite(index) && index >= 0 && total > 0
      ? `位置 ${index + 1} / ${total}`
      : "EPUB";
  })();
  const epubProgressStatus = locationsState === "ready"
    ? `${progressValue}%`
    : locationsState === "pending" ? "计算中" : "不可用";

  return (
    <div className="epub-reader-shell">
      <ReaderProgressBar
        leadingLabel={epubPositionLabel}
        progress={progressValue}
        trailingLabel={epubProgressStatus}
        accessibleLabel={`EPUB 阅读进度：${progressLabel}`}
        disabled={locationsState !== "ready"}
        onChange={handleProgressChange}
      />
      <div
        className="epub-viewport thin-scrollbar"
        style={{ backgroundColor: darkMode ? backgroundColor : undefined }}
      >
        {error && <div className="reader-message error-message">{error}</div>}
        <div className="epub-host" ref={hostRef} />
      </div>
    </div>
  );
}
