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

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type OpenDocument = {
  id?: string;
  path?: string;
  name: string;
  format: "PDF" | "EPUB";
  buffer: ArrayBuffer;
  locator?: PageDockReaderLocator | null;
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

export default function ReaderView() {
  const [document, setDocument] = useState<OpenDocument | null>(null);
  const [zoom, setZoom] = useState(1);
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
    const item = navigationItems[Number(event.target.value)];
    if (item) setNavigationRequest(item);
  };

  const handleSearchResultRequest = (event: ChangeEvent<HTMLSelectElement>) => {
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
    const loadLibraryBook = async (bookId?: string) => {
      setIsLoading(true);
      setError("");
      try {
        const payload = bookId
          ? await window.pageDock.loadBook(bookId)
          : await window.pageDock.getCurrentBook();
        if (!isActive || !payload) return;
        if (!payload.data) {
          setDocument(null);
          setError(`无法读取文件：${payload.book.title}`);
          return;
        }
        const data = payload.data;
        setNavigationItems([]);
        setNavigationRequest(null);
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
        });
        setZoom(payload.locator?.format === "pdf" ? payload.locator.zoom ?? 1 : 1);
      } catch (cause) {
        if (isActive) setError(cause instanceof Error ? cause.message : "加载书籍失败。");
      } finally {
        if (isActive) setIsLoading(false);
      }
    };

    const unsubscribe = window.pageDock.onBookOpen((bookId) => {
      void loadLibraryBook(bookId);
    });
    void loadLibraryBook();
    return () => {
      isActive = false;
      unsubscribe();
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
    setZoom(1);
    try {
      const buffer = await file.arrayBuffer();
      setNavigationItems([]);
      setNavigationRequest(null);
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
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "读取文件失败。");
    } finally {
      setIsLoading(false);
    }
  };

  const adjustZoom = (delta: number) => {
    setZoom((current) => Math.min(2.5, Math.max(0.5, Math.round((current + delta) * 10) / 10)));
  };

  return (
    <section className="reader-view">
      <div className="reader-toolbar">
        <button type="button" onClick={() => fileInputRef.current?.click()}>
          打开 PDF / EPUB
        </button>
        <input
          ref={fileInputRef}
          className="file-input"
          type="file"
          accept=".pdf,.epub,application/pdf,application/epub+zip"
          onChange={(event) => void handleOpenFile(event.target.files?.[0])}
        />
        {navigationItems.length > 0 && (
          <select
            className="reader-toc-select"
            aria-label="目录"
            value=""
            onChange={handleNavigationRequest}
          >
            <option value="">目录</option>
            {navigationItems.map((item, index) => (
              <option key={`${item.label}-${index}`} value={index}>
                {`${"　".repeat(item.depth)}${item.label}`}
              </option>
            ))}
          </select>
        )}
        {document && (
          <>
            <span className="document-title" title={document.name}>{document.name}</span>
            <div className="zoom-controls" aria-label="缩放控制">
              <button type="button" aria-label="缩小" onClick={() => adjustZoom(-0.1)}>−</button>
              <button type="button" className="zoom-value" onClick={() => setZoom(1)}>
                {Math.round(zoom * 100)}%
              </button>
              <button type="button" aria-label="放大" onClick={() => adjustZoom(0.1)}>+</button>
            </div>
          </>
        )}
      </div>

      {document && (
        <div className="reader-search-bar">
          <input
            type="search"
            value={searchQuery}
            placeholder="搜索当前文档"
            aria-label="搜索当前文档"
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") runSearch();
            }}
          />
          <button type="button" onClick={runSearch} disabled={!searchQuery.trim()}>
            搜索
          </button>
          {searchStatus && <span className="search-status">{searchStatus}</span>}
          {searchResults.length > 0 && (
            <select
              className="reader-search-results"
              aria-label="搜索结果"
              value=""
              onChange={handleSearchResultRequest}
            >
              <option value="">跳转到结果</option>
              {searchResults.map((item, index) => (
                <option key={`${item.label}-${index}`} value={index}>{item.label}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {document?.format === "PDF" && (
        <div className="ocr-toolbar">
          <select
            aria-label="OCR 语言"
            value={ocrLanguage}
            onChange={(event) => setOcrLanguage(event.target.value as PageDockOcrLanguage)}
          >
            <option value="zh-Hans">简体中文</option>
            <option value="en-US">English</option>
            <option value="mixed">中英混合</option>
          </select>
          <button
            type="button"
            onClick={() => startOcr(false)}
            disabled={!document.id || isOcrRunning}
            title={document.id ? "识别当前 PDF 页" : "请先从本地书库打开 PDF"}
          >
            识别当前页
          </button>
          <button
            type="button"
            onClick={() => startOcr(true)}
            disabled={!document.id || isOcrRunning}
            title={document.id ? "按顺序识别整本 PDF" : "请先从本地书库打开 PDF"}
          >
            识别整本
          </button>
          {isOcrRunning && <button type="button" onClick={cancelOcr}>取消</button>}
          {Object.keys(ocrPages).length > 0 && (
            <button type="button" onClick={() => setPdfViewMode((mode) => mode === "page" ? "reflow" : "page")}>
              {pdfViewMode === "page" ? "重排文字" : "返回原页"}
            </button>
          )}
          {ocrProgress && <span className="search-status">{ocrProgress}</span>}
        </div>
      )}

      <div className="reader-stage">
        {isLoading && <div className="reader-message">正在读取文档…</div>}
        {error && <div className="reader-message error-message">{error}</div>}
        {!document && !isLoading && !error && (
          <div className="reader-message empty-reader">
            从书库打开一本书，或选择本地 PDF / EPUB 文件。
          </div>
        )}
        {document?.format === "PDF" && (
          <PdfDocumentView
            key={`${document.name}:pdfjs`}
            document={document}
            zoom={zoom}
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
            onPosition={queuePositionSave}
            onNavigationItems={handleNavigationItems}
            navigationRequest={navigationRequest}
            searchQuery={submittedSearchQuery}
            searchRequestId={searchRequestId}
            onSearchResults={handleSearchResults}
          />
        )}
      </div>
    </section>
  );
}

function PdfDocumentView({
  document,
  zoom,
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
  onOcrPage,
  onOcrError,
  onOcrProgress,
  onOcrComplete,
  onCurrentPage,
}: {
  document: OpenDocument;
  zoom: number;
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
  onPositionRef.current = onPosition;
  onNavigationItemsRef.current = onNavigationItems;
  onSearchResultsRef.current = onSearchResults;
  onOcrPageRef.current = onOcrPage;
  onOcrErrorRef.current = onOcrError;
  onOcrProgressRef.current = onOcrProgress;
  onOcrCompleteRef.current = onOcrComplete;
  onCurrentPageRef.current = onCurrentPage;

  useEffect(() => {
    const task = getDocument({ data: new Uint8Array(document.buffer.slice(0)) });
    let isActive = true;
    task.promise.then(
      (loadedPdf) => {
        if (isActive) setPdf(loadedPdf);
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
      <div className="ocr-reflow-root">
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
    <div className="pdf-scroll-root" ref={scrollRootRef} onScroll={handleScroll}>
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
  onPosition,
  onNavigationItems,
  navigationRequest,
  searchQuery,
  searchRequestId,
  onSearchResults,
}: {
  document: OpenDocument;
  zoom: number;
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
  onPositionRef.current = onPosition;
  onNavigationItemsRef.current = onNavigationItems;
  onSearchResultsRef.current = onSearchResults;
  const [error, setError] = useState("");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let book: Book | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let isActive = true;

    try {
      book = ePub(document.buffer);
      bookRef.current = book;
      void book.loaded.navigation.then((navigation) => {
        if (isActive) onNavigationItemsRef.current(flattenEpubNavigation(navigation.toc));
      }).catch(() => {
        if (isActive) onNavigationItemsRef.current([]);
      });
      const rendition = book.renderTo(host, {
        width: "100%",
        height: "100%",
        flow: "scrolled-doc",
        spread: "none",
      });
      renditionRef.current = rendition;
      const handleRelocated = (location: { start: { cfi: string; href?: string; percentage: number } }) => {
        if (!location?.start?.cfi) return;
        onPositionRef.current({
          format: "epub",
          cfi: location.start.cfi,
          href: location.start.href,
          fraction: location.start.percentage,
        });
      };
      rendition.on("relocated", handleRelocated);
      const locator = document.locator?.format === "epub" ? document.locator.cfi : undefined;
      void rendition.display(locator).then(() => {
        if (!isActive) return;
        resizeObserver = new ResizeObserver(([entry]) => {
          rendition.resize(entry.contentRect.width, entry.contentRect.height);
        });
        resizeObserver.observe(host);
      }).catch((cause: unknown) => {
        if (isActive) setError(cause instanceof Error ? cause.message : "EPUB 渲染失败。");
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "EPUB 解析失败。");
    }

    return () => {
      isActive = false;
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
      const sections: ReturnType<Book["spine"]["get"]>[] = [];
      book.spine.each((section: ReturnType<Book["spine"]["get"]>) => sections.push(section));
      const results: ReaderNavigationItem[] = [];
      for (const section of sections) {
        if (!isActive || results.length >= 100) break;
        try {
          await section.load(book.load.bind(book));
          const searchableSection = section as unknown as {
            find: (query: string) => { cfi: string; excerpt: string }[];
          };
          for (const match of searchableSection.find(query)) {
            results.push({
              format: "EPUB",
              label: `${section.href}: ${match.excerpt.slice(0, 100)}`,
              depth: 0,
              target: match.cfi,
            });
            if (results.length >= 100) break;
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

  return (
    <div className="epub-viewport">
      {error && <div className="reader-message error-message">{error}</div>}
      <div className="epub-host" ref={hostRef} />
    </div>
  );
}
