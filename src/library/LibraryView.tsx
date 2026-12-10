import { useCallback, useEffect, useState } from "react";
import useAppUpdate, { getUpdateAction, getUpdateStatus } from "../update/useAppUpdate";

const TOAST_DURATION_MS = { success: 4000, error: 8000 };

type LibraryToast = { kind: keyof typeof TOAST_DURATION_MS; message: string };

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getDisplayPath = (filePath: string) =>
  filePath.split(/[\\/]/).filter(Boolean).slice(-2).join("/");

const formatReadingProgress = (book: PageDockLibraryBook) => {
  const progress = book.readingProgress;
  if (progress?.format === "pdf") {
    return progress.totalPages
      ? `${Math.round((progress.page / progress.totalPages) * 100)}%`
      : `第 ${progress.page} 页`;
  }
  if (progress?.format === "epub") return `${Math.round(progress.fraction * 100)}%`;
  return book.lastReadAt === null ? "未读" : "—";
};

export default function LibraryView({
  isDarkMode,
  onToggleTheme,
}: {
  isDarkMode: boolean;
  onToggleTheme: () => void;
}) {
  const [library, setLibrary] = useState<PageDockLibraryState>({ books: [], roots: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<LibraryToast | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState("Alt+Shift+R");
  const [appVersion, setAppVersion] = useState("");
  const [isSavingShortcut, setIsSavingShortcut] = useState(false);
  const [activePopover, setActivePopover] = useState(false);
  const update = useAppUpdate();
  const updateAction = getUpdateAction(update.state);
  const updateStatus = getUpdateStatus(update.state);
  const buildLabel = update.state.status === "unavailable"
    ? (update.state.reason === "test-build" ? "（测试版）" : "（开发模式）")
    : "";

  const refreshState = useCallback(async () => {
    const state = await window.pageDock.getLibraryState();
    setLibrary(state);
    setLoadError("");
  }, []);

  useEffect(() => {
    refreshState()
      .catch((cause: unknown) => {
        setLoadError(cause instanceof Error ? cause.message : "读取书库失败。");
      })
      .finally(() => setIsLoading(false));
  }, [refreshState]);

  useEffect(() => window.pageDock.onBookRemoved(() => {
    void refreshState().then(() => {
      setToast({ kind: "success", message: "已从书库移除。" });
    }).catch(() => {
      setToast({ kind: "error", message: "书目已移除，但暂时无法刷新列表。" });
    });
  }), [refreshState]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current === toast ? null : current));
    }, TOAST_DURATION_MS[toast.kind]);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    window.pageDock.getAppInfo().then((info) => {
      setShortcutDraft(info.toggleShortcut);
      setAppVersion(info.version);
    });
  }, []);

  const runLibraryAction = async (
    action: () => Promise<PageDockLibraryResult>,
    successMessage: (result: PageDockLibraryResult) => string,
  ) => {
    setToast(null);
    setIsWorking(true);
    try {
      const result = await action();
      if (result.canceled) return;
      await refreshState();
      setToast({ kind: "success", message: successMessage(result) });
    } catch (cause) {
      setToast({ kind: "error", message: cause instanceof Error ? cause.message : "书库操作失败。" });
    } finally {
      setIsWorking(false);
    }
  };

  const handleChooseFiles = () =>
    runLibraryAction(
      () => window.pageDock.chooseFiles(),
      (result) => `已添加或更新 ${result.addedOrUpdated || 0} 本书。`,
    );

  const handleChooseFolders = () =>
    runLibraryAction(
      () => window.pageDock.chooseFolders(),
      (result) => `扫描完成：发现 ${result.scannedFiles ?? 0} 个 PDF/EPUB 文件${result.unavailableRoots ? `，${result.unavailableRoots} 项无法访问` : ""}。`,
    );

  const handleRefresh = () =>
    runLibraryAction(
      () => window.pageDock.refreshLibrary(),
      (result) => `已检查 ${result.checkedFiles ?? 0} 本书${result.missingFiles ? `，${result.missingFiles} 本缺失` : ""}${result.unavailableFiles ? `，${result.unavailableFiles} 本无法检查` : ""}。`,
    );

  const handleOpenBook = async (book: PageDockBook) => {
    if (book.availability !== "available") return;
    setToast(null);
    try {
      await window.pageDock.openBook(book.id);
    } catch (cause) {
      setToast({ kind: "error", message: cause instanceof Error ? cause.message : "无法打开这本书。" });
      await refreshState().catch(() => {});
    }
  };

  const handleSelectBook = (book: PageDockBook) => {
    if (isWorking) return;
    if (book.availability === "available") {
      void handleOpenBook(book);
    } else {
      void handleRelocateBook(book);
    }
  };

  const handleRelocateBook = (book: PageDockBook) =>
    runLibraryAction(() => window.pageDock.relocateBook(book.id), () => "书籍路径已更新。");

  const handleBookMenu = (book: PageDockBook) => {
    if (isWorking) return;
    void window.pageDock.showBookMenu(book.id).catch(() => {
      setToast({ kind: "error", message: "无法打开书目菜单。" });
    });
  };

  const handleSaveShortcut = async () => {
    setToast(null);
    setIsSavingShortcut(true);
    try {
      const result = await window.pageDock.setToggleShortcut(shortcutDraft.trim());
      if (!result.ok) {
        setToast({ kind: "error", message: result.error || "快捷键不可用。" });
        setShortcutDraft(result.shortcut);
      } else {
        setShortcutDraft(result.shortcut);
        setToast({ kind: "success", message: "全局快捷键已更新。" });
      }
    } catch (cause) {
      setToast({ kind: "error", message: cause instanceof Error ? cause.message : "保存快捷键失败。" });
    } finally {
      setIsSavingShortcut(false);
    }
  };

  return (
    <main
      className="library-shell"
      onPointerEnter={() => window.pageDock.edgePointerEnter()}
      onPointerLeave={() => window.pageDock.edgePointerLeave()}
    >
      <div className="window-drag-region" aria-hidden="true" />
      <section className="library-surface" aria-label="书籍列表">
        <div className={`library-book-rows thin-scrollbar ${isLoading || loadError || library.books.length === 0 ? "is-empty" : ""}`}>
          {isLoading ? (
            <div className="library-empty">正在读取书库…</div>
          ) : loadError ? (
            <div className="library-empty" role="alert">
              <strong>读取书库失败</strong>
              <span>{loadError}</span>
            </div>
          ) : library.books.length === 0 ? (
            <div className="library-empty">
              <strong>书库还是空的</strong>
              <span>添加 PDF/EPUB 文件，或选择一个目录进行递归扫描。</span>
            </div>
          ) : (
            library.books.map((book) => {
              const progress = formatReadingProgress(book);
              const progressLabel = `阅读进度：${progress === "—" ? "暂无记录" : progress}`;
              const openLabel = book.availability === "missing" ? "文件缺失，点击重新定位" : "点击打开";
              return (
                <article
                  className={`library-book-row ${book.availability === "missing" ? "is-missing" : ""}`}
                  key={book.id}
                  role="button"
                  tabIndex={isWorking ? -1 : 0}
                  aria-disabled={isWorking}
                  onClick={() => handleSelectBook(book)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    handleBookMenu(book);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleSelectBook(book);
                    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                      event.preventDefault();
                      handleBookMenu(book);
                    }
                  }}
                  aria-label={`${book.title}，${progressLabel}，${openLabel}`}
                >
                  <span className="library-book-title">
                    <strong title={book.title}>{book.title}</strong>
                    <span title={book.path}>{getDisplayPath(book.path)}</span>
                  </span>
                  <span className="format-pill">{book.format}</span>
                  <span className="book-size">{formatBytes(book.size)}</span>
                  <span className="book-progress" title={progressLabel}>{progress}</span>
                </article>
              );
            })
          )}
        </div>

        <div className="library-edge-shade" aria-hidden="true" />
        <div className="library-edge-shade bottom" aria-hidden="true" />

        <div className="library-overlay library-top-overlay" aria-label="书库操作">
          <div className="library-brand-chip">PageDock <span>/ 书库</span></div>
          <div className="library-tool-group">
            <button
              className="ui-button"
              type="button"
              onClick={() => void handleChooseFiles()}
              disabled={isWorking}
            >
              <span aria-hidden="true">＋</span> 文件
            </button>
            <button
              className="ui-button"
              type="button"
              onClick={() => void handleChooseFolders()}
              disabled={isWorking}
            >
              扫描目录
            </button>
            <button
              className="ui-button icon-button theme-mode-button"
              type="button"
              aria-label={isDarkMode ? "切换浅色模式" : "切换深色模式"}
              aria-pressed={isDarkMode}
              title={isDarkMode ? "切换浅色模式" : "切换深色模式"}
              onClick={onToggleTheme}
            >
              {isDarkMode ? "☀" : "☾"}
            </button>
            <button
              className={`ui-button icon-button ${activePopover ? "is-active" : ""}`}
              type="button"
              aria-label="更多书库操作"
              aria-expanded={activePopover}
              aria-controls="libraryMorePopover"
              onClick={() => setActivePopover((active) => !active)}
            >
              •••
            </button>
          </div>
        </div>

        {activePopover && (
          <section className="library-popover" id="libraryMorePopover" aria-label="更多书库操作">
            <p className="popover-title">书库设置</p>
            <div className="popover-row"><span>书目</span><small>{library.books.length} 本</small></div>
            <div className="popover-row"><span>扫描目录</span><small>{library.roots.length} 个</small></div>
            <div className="popover-divider" />
            <label className="shortcut-label" htmlFor="libraryShortcut">隐藏 / 恢复阅读窗</label>
            <input
              id="libraryShortcut"
              aria-label="全局快捷键组合"
              value={shortcutDraft}
              placeholder="Alt+Shift+R"
              onChange={(event) => setShortcutDraft(event.target.value)}
            />
            <button
              className="ui-button ui-button-primary shortcut-save-button"
              type="button"
              onClick={() => void handleSaveShortcut()}
              disabled={isSavingShortcut}
            >
              {isSavingShortcut ? "保存中…" : "保存快捷键"}
            </button>
            {library.roots.length > 0 && (
              <div className="popover-roots" aria-label="已扫描目录">
                {library.roots.map((root) => (
                  <span className="root-chip" key={root.path} title={root.path}>
                    {getDisplayPath(root.path)}
                  </span>
                ))}
              </div>
            )}
            <button
              className="popover-row popover-action-row"
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isWorking || (library.books.length === 0 && !loadError)}
            >
              <span>{isWorking ? "正在刷新…" : "刷新书库"}</span>
            </button>
            <div className="popover-divider" />
            <div className="update-row">
              <span>版本 {appVersion}{buildLabel}</span>
              {updateAction && (
                <button
                  className={`ui-button ${updateAction.primary ? "ui-button-primary" : ""}`}
                  type="button"
                  disabled={updateAction.disabled}
                  onClick={() => {
                    if (updateAction.run) void update[updateAction.run]();
                  }}
                >
                  {updateAction.label}
                </button>
              )}
            </div>
            {updateStatus && (
              <p
                className={`update-status ${update.state.status === "error" ? "is-error" : ""}`}
                role="status"
                aria-live="polite"
              >
                {updateStatus}
              </p>
            )}
          </section>
        )}

        <div className="library-hint" aria-hidden="true">移入列表显示操作</div>

        {toast && (
          <p className={`library-toast ${toast.kind === "error" ? "is-error" : ""}`} role="status" aria-live="polite">
            {toast.message}
          </p>
        )}
      </section>
    </main>
  );
}
