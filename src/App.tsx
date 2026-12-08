import { lazy, Suspense, useEffect, useState } from "react";
import LibraryView from "./library/LibraryView";

const ReaderView = lazy(() => import("./reader/ReaderView"));

export default function App() {
  const [view, setView] = useState<"library" | "reader">(() =>
    new URLSearchParams(window.location.search).get("view") === "reader" ? "reader" : "library",
  );

  useEffect(() => window.pageDock.onViewChange(setView), []);

  return view === "reader" ? <ReaderWindow /> : <LibraryView />;
}

function ReaderWindow() {
  return (
    <main className="reader-shell">
      <div className="window-drag-region" aria-hidden="true" />
      <Suspense fallback={<div className="reader-message">正在加载阅读引擎…</div>}>
        <ReaderView />
      </Suspense>
    </main>
  );
}
