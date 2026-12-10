import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import LibraryView from "./library/LibraryView";
import UpdateBanner from "./update/UpdateBanner";

const ReaderView = lazy(() => import("./reader/ReaderView"));

export default function App({ initialPreferences }: { initialPreferences: PageDockPreferences }) {
  const [view, setView] = useState<"library" | "reader">(() =>
    new URLSearchParams(window.location.search).get("view") === "reader" ? "reader" : "library",
  );
  const [preferences, setPreferences] = useState(initialPreferences);
  const isDarkMode = preferences.theme === "dark";

  useEffect(() => window.pageDock.onViewChange(setView), []);
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
  }, [preferences.theme]);

  const updatePreferences = useCallback((patch: Partial<PageDockPreferences>) => {
    setPreferences((current) => ({ ...current, ...patch }));
    void window.pageDock.updatePreferences(patch).catch((error) => {
      console.warn("Could not save reader preferences:", error);
    });
  }, []);

  const toggleTheme = () => updatePreferences({ theme: isDarkMode ? "light" : "dark" });

  return (
    <>
      {view === "reader"
        ? <ReaderWindow preferences={preferences} onPreferencesChange={updatePreferences} />
        : <LibraryView isDarkMode={isDarkMode} onToggleTheme={toggleTheme} />}
      <UpdateBanner />
    </>
  );
}

function ReaderWindow({ preferences, onPreferencesChange }: {
  preferences: PageDockPreferences;
  onPreferencesChange: (patch: Partial<PageDockPreferences>) => void;
}) {
  return (
    <main
      className="reader-shell"
      onPointerEnter={() => window.pageDock.edgePointerEnter()}
      onPointerLeave={() => window.pageDock.edgePointerLeave()}
    >
      <div className="window-drag-region" aria-hidden="true" />
      <Suspense fallback={<div className="reader-message">正在加载阅读引擎…</div>}>
        <ReaderView preferences={preferences} onPreferencesChange={onPreferencesChange} />
      </Suspense>
    </main>
  );
}
