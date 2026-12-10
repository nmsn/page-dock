import { lazy, Suspense, useEffect, useState } from "react";
import LibraryView from "./library/LibraryView";
import UpdateBanner from "./update/UpdateBanner";

const ReaderView = lazy(() => import("./reader/ReaderView"));
type AppTheme = "dark" | "light";

const getInitialTheme = (): AppTheme => {
  try {
    const savedTheme = localStorage.getItem("page-dock:theme");
    if (savedTheme === "dark" || savedTheme === "light") return savedTheme;
    const legacyDocumentTheme = localStorage.getItem("page-dock:pdf-dark-mode");
    if (legacyDocumentTheme === "true") return "dark";
    if (legacyDocumentTheme === "false") return "light";
  } catch {
    // The default theme still works when local storage is unavailable.
  }
  return "dark";
};

export default function App() {
  const [view, setView] = useState<"library" | "reader">(() =>
    new URLSearchParams(window.location.search).get("view") === "reader" ? "reader" : "library",
  );
  const [theme, setTheme] = useState<AppTheme>(getInitialTheme);
  const isDarkMode = theme === "dark";

  useEffect(() => window.pageDock.onViewChange(setView), []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("page-dock:theme", theme);
    } catch {
      // Keep the theme for this session when local storage is unavailable.
    }
  }, [theme]);

  const toggleTheme = () => setTheme((current) => current === "dark" ? "light" : "dark");

  return (
    <>
      {view === "reader"
        ? <ReaderWindow isDarkMode={isDarkMode} />
        : <LibraryView isDarkMode={isDarkMode} onToggleTheme={toggleTheme} />}
      <UpdateBanner />
    </>
  );
}

function ReaderWindow({ isDarkMode }: { isDarkMode: boolean }) {
  return (
    <main
      className="reader-shell"
      onPointerEnter={() => window.pageDock.edgePointerEnter()}
      onPointerLeave={() => window.pageDock.edgePointerLeave()}
    >
      <div className="window-drag-region" aria-hidden="true" />
      <Suspense fallback={<div className="reader-message">正在加载阅读引擎…</div>}>
        <ReaderView isDarkMode={isDarkMode} />
      </Suspense>
    </main>
  );
}
