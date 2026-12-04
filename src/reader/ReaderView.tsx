import { useCallback, useEffect, useRef, useState } from "react";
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

export default function ReaderView() {
  const [document, setDocument] = useState<OpenDocument | null>(null);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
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
          />
        )}
        {document?.format === "EPUB" && (
          <EpubDocumentView
            key={`${document.name}:epubjs`}
            document={document}
            zoom={zoom}
            onPosition={queuePositionSave}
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
}: {
  document: OpenDocument;
  zoom: number;
  onPosition: (locator: PageDockReaderLocator) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [viewportWidth, setViewportWidth] = useState(0);
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;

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
    const offset = Math.max(0, anchorTop - currentPage.getBoundingClientRect().top);
    onPositionRef.current({ format: "pdf", page: pageNumber, offset, zoom });
  };

  if (error) return <div className="reader-message error-message">{error}</div>;
  if (!pdf) return <div className="reader-message">正在解析 PDF…</div>;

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
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  scrollRoot: HTMLElement | null;
  viewportWidth: number;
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
  }, [baseWidth, isVisible, page, viewportWidth, zoom]);

  return (
    <div className="pdf-page-shell" data-page-number={pageNumber} ref={shellRef}>
      {page && baseWidth > 0 ? (
        <div className="pdf-page-content" style={{ aspectRatio: `${baseWidth} / ${page.getViewport({ scale: 1 }).height}` }}>
          <canvas ref={canvasRef} />
          <div className="textLayer" ref={textLayerRef} />
        </div>
      ) : <div className="pdf-page-skeleton" />}
    </div>
  );
}

function EpubDocumentView({
  document,
  zoom,
  onPosition,
}: {
  document: OpenDocument;
  zoom: number;
  onPosition: (locator: PageDockReaderLocator) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<Rendition | null>(null);
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;
  const [error, setError] = useState("");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let book: Book | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let isActive = true;

    try {
      book = ePub(document.buffer);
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
      book?.destroy();
      host.replaceChildren();
    };
  }, [document]);

  useEffect(() => {
    renditionRef.current?.themes.fontSize(`${Math.round(100 * zoom)}%`);
  }, [zoom]);

  return (
    <div className="epub-viewport">
      {error && <div className="reader-message error-message">{error}</div>}
      <div className="epub-host" ref={hostRef} />
    </div>
  );
}
