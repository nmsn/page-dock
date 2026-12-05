import { useCallback, useEffect, useState } from "react";

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getDisplayPath = (filePath: string) =>
  filePath.split(/[\\/]/).filter(Boolean).slice(-2).join("/");

export default function LibraryView() {
  const [library, setLibrary] = useState<PageDockLibraryState>({ books: [], roots: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [shortcutDraft, setShortcutDraft] = useState("Alt+Shift+R");
  const [isSavingShortcut, setIsSavingShortcut] = useState(false);

  const refreshState = useCallback(async () => {
    const state = await window.pageDock.getLibraryState();
    setLibrary(state);
  }, []);

  useEffect(() => {
    refreshState()
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : "读取书库失败。");
      })
      .finally(() => setIsLoading(false));
  }, [refreshState]);

  useEffect(() => {
    window.pageDock.getAppInfo().then((info) => setShortcutDraft(info.toggleShortcut));
  }, []);

  const runLibraryAction = async (
    action: () => Promise<PageDockLibraryResult>,
    successMessage: (result: PageDockLibraryResult) => string,
  ) => {
    setError("");
    setNotice("");
    setIsWorking(true);
    try {
      const result = await action();
      await refreshState();
      setNotice(successMessage(result));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "书库操作失败。");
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
      (result) => `扫描完成：发现 ${result.scannedFiles || 0} 个 PDF/EPUB 文件。`,
    );

  const handleRefresh = () =>
    runLibraryAction(
      () => window.pageDock.refreshLibrary(),
      (result) => `刷新完成：检查 ${result.scannedFiles || 0} 个文件。`,
    );

  const handleOpenBook = async (book: PageDockBook) => {
    if (book.availability !== "available") return;
    setError("");
    try {
      await window.pageDock.openBook(book.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开这本书。");
      await refreshState();
    }
  };

  const handleRelocateBook = async (book: PageDockBook) => {
    setError("");
    setIsWorking(true);
    try {
      await window.pageDock.relocateBook(book.id);
      await refreshState();
      setNotice("书籍路径已更新。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重新定位失败。");
    } finally {
      setIsWorking(false);
    }
  };

  const handleSaveShortcut = async () => {
    setError("");
    setNotice("");
    setIsSavingShortcut(true);
    try {
      const result = await window.pageDock.setToggleShortcut(shortcutDraft.trim());
      if (!result.ok) {
        setError(result.error || "快捷键不可用。");
        setShortcutDraft(result.shortcut);
      } else {
        setShortcutDraft(result.shortcut);
        setNotice("全局快捷键已更新。");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存快捷键失败。");
    } finally {
      setIsSavingShortcut(false);
    }
  };

  return (
    <main className="shell library-shell">
      <header className="titlebar">
        <div className="brand-mark" aria-hidden="true">P</div>
        <div>
          <p className="eyebrow">LOCAL LIBRARY</p>
          <h1>PageDock</h1>
        </div>
      </header>

      <section className="status-card library-summary">
        <span className="status-dot" />
        <div>
          <p className="status-title">本地书库</p>
          <p className="status-copy">
            {library.books.length} 本书 · {library.roots.length} 个扫描目录
          </p>
        </div>
      </section>

      <div className="library-actions">
        <button type="button" onClick={() => void handleChooseFiles()} disabled={isWorking}>
          添加文件
        </button>
        <button type="button" onClick={() => void handleChooseFolders()} disabled={isWorking}>
          添加文件夹
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void handleRefresh()}
          disabled={isWorking || library.roots.length === 0}
        >
          {isWorking ? "正在扫描…" : "手动刷新"}
        </button>
      </div>

      <section className="shortcut-settings" aria-label="全局快捷键设置">
        <div className="shortcut-settings-copy">
          <strong>隐藏 / 恢复阅读窗</strong>
          <span>Electron accelerator；Alt 对应 macOS Option</span>
        </div>
        <input
          aria-label="全局快捷键组合"
          value={shortcutDraft}
          placeholder="Alt+Shift+R"
          onChange={(event) => setShortcutDraft(event.target.value)}
        />
        <button type="button" onClick={() => void handleSaveShortcut()} disabled={isSavingShortcut}>
          {isSavingShortcut ? "保存中…" : "保存"}
        </button>
      </section>

      {library.roots.length > 0 && (
        <section className="library-roots" aria-label="已扫描目录">
          {library.roots.map((root) => (
            <span className="root-chip" key={root.path} title={root.path}>
              {getDisplayPath(root.path)}
            </span>
          ))}
        </section>
      )}

      {(error || notice) && (
        <p className={error ? "library-feedback error-message" : "library-feedback"} role="status">
          {error || notice}
        </p>
      )}

      <section className="library-list" aria-label="书籍列表">
        <div className="library-list-header">
          <span>书名</span>
          <span>格式</span>
          <span>大小</span>
          <span>状态</span>
          <span />
        </div>
        {isLoading ? (
          <div className="library-empty">正在读取书库…</div>
        ) : library.books.length === 0 ? (
          <div className="library-empty">
            <strong>书库还是空的</strong>
            <span>添加 PDF/EPUB 文件，或选择一个目录进行递归扫描。</span>
          </div>
        ) : (
          <div className="library-book-rows">
            {library.books.map((book) => (
              <article
                className={`library-book-row ${book.availability === "missing" ? "is-missing" : ""}`}
                key={book.id}
                onDoubleClick={() => void handleOpenBook(book)}
              >
                <div className="library-book-title">
                  <strong title={book.title}>{book.title}</strong>
                  <span title={book.path}>{getDisplayPath(book.path)}</span>
                </div>
                <span className="format-pill">{book.format}</span>
                <span className="book-size">{formatBytes(book.size)}</span>
                <span className="book-status">
                  {book.availability === "available" ? "可用" : "文件缺失"}
                </span>
                <button
                  className="open-book-button"
                  type="button"
                  disabled={isWorking}
                  onClick={() => void (book.availability === "available"
                    ? handleOpenBook(book)
                    : handleRelocateBook(book))}
                >
                  {book.availability === "available" ? "打开" : "重新定位"}
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer className="footer library-footer">
        <span>原文件保留在当前路径 · 手动刷新目录以检查变化</span>
      </footer>
    </main>
  );
}
