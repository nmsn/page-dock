import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import defaults from "../electron/preference-defaults.json";
import App from "./App";
import "./style.css";

async function start() {
  let preferences = defaults as PageDockPreferences;
  try {
    preferences = await window.pageDock.getPreferences();
  } catch (error) {
    console.warn("Could not load reader preferences:", error);
  }
  // Library EPUB indexes now belong to their books in SQLite. Old browser copies are disposable.
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith("page-dock:epub-locations:library%3A")) localStorage.removeItem(key);
    }
  } catch {
    // Browser storage can be unavailable. The new cache still works.
  }
  document.documentElement.dataset.theme = preferences.theme;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialPreferences={preferences} />
    </StrictMode>,
  );
}

void start();
