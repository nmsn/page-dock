import { lazy, Suspense, useEffect, useState } from "react";
import LibraryView from "./library/LibraryView";

const ReaderView = lazy(() => import("./reader/ReaderView"));

const formatShortcut = (shortcut: string) =>
  shortcut
    .replaceAll("CommandOrControl", "⌘")
    .replaceAll("Command", "⌘")
    .replaceAll("Control", "⌃")
    .replaceAll("Alt", "⌥")
    .replaceAll("Shift", "⇧")
    .replaceAll("+", " ");

export default function App() {
  const view = new URLSearchParams(window.location.search).get("view");
  return view === "reader" ? <ReaderWindow /> : <LibraryView />;
}

function ReaderWindow() {
  const [runtime, setRuntime] = useState<PageDockAppInfo | null>(null);

  useEffect(() => {
    const refresh = () => {
      window.pageDock.getAppInfo().then(setRuntime).catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  return (
    <main className="shell">
      <header className="titlebar">
        <div className="brand-mark" aria-hidden="true">P</div>
        <div>
          <p className="eyebrow">FLOATING READER</p>
          <h1>PageDock</h1>
        </div>
      </header>

      <section className="status-card" aria-live="polite">
        <span className="status-dot" />
        <div>
          <p className="status-title">本地阅读已就绪</p>
          <p className="status-copy">PDF.js + epubjs · 文件仅在本机打开。</p>
        </div>
      </section>

      <Suspense fallback={<div className="reader-message">正在加载阅读引擎…</div>}>
        <ReaderView />
      </Suspense>

      <footer className="footer">
        <span>{runtime ? `${runtime.platform} · ${runtime.arch}` : "正在读取运行环境"}</span>
        <div className="reader-window-actions">
          <button type="button" onClick={() => void window.pageDock.showLibrary()}>
            返回书库
          </button>
          <button type="button" onClick={() => void window.pageDock.toggleVisibility()}>
            隐藏窗口
            <kbd>{formatShortcut(runtime?.toggleShortcut || "Alt+Shift+R")}</kbd>
          </button>
        </div>
      </footer>
    </main>
  );
}
