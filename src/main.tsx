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
  document.documentElement.dataset.theme = preferences.theme;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialPreferences={preferences} />
    </StrictMode>,
  );
}

void start();
