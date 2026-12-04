import { useEffect, useState } from "react";
import ReaderView from "./reader/ReaderView";

export default function App() {
  const [runtime, setRuntime] = useState<PageDockAppInfo | null>(null);

  useEffect(() => {
    window.pageDock.getAppInfo().then(setRuntime);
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

      <ReaderView />

      <footer className="footer">
        <span>{runtime ? `${runtime.platform} · ${runtime.arch}` : "正在读取运行环境"}</span>
        <button type="button" onClick={() => void window.pageDock.toggleVisibility()}>
          隐藏窗口
          <kbd>⌥ ⇧ R</kbd>
        </button>
      </footer>
    </main>
  );
}
