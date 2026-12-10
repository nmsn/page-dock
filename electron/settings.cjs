const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const DEFAULT_PREFERENCES = require("./preference-defaults.json");

const VALID_VALUES = {
  theme: ["dark", "light"],
  epubLineSpacing: ["book", "1.2", "1.4", "1.6", "1.8", "2"],
  epubTextColor: ["#E7E7E7", "#DFDFDF", "#D8D8DC", "#D0D1D6"],
  epubBackgroundColor: ["#0c0d10", "#111216", "#18191b", "#202124"],
  epubFontChoice: ["book", "system"],
};

const LEGACY_KEYS = {
  theme: "page-dock:theme",
  epubZoom: "page-dock:epub-zoom",
  epubLineSpacing: "page-dock:epub-line-spacing",
  epubTextColor: "page-dock:epub-text-color",
  epubBackgroundColor: "page-dock:epub-background-color",
  epubFontChoice: "page-dock:epub-font-choice",
};
const LEGACY_THEME_KEY = "page-dock:pdf-dark-mode";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const cleanPreferences = (input) => {
  const result = {};
  if (!isObject(input)) return result;
  for (const [name, values] of Object.entries(VALID_VALUES)) {
    if (values.includes(input[name])) result[name] = input[name];
  }
  if (typeof input.epubZoom === "number" && Number.isFinite(input.epubZoom) && input.epubZoom > 0) {
    result.epubZoom = Math.min(2.5, Math.max(0.5, Math.round(input.epubZoom * 10) / 10));
  }
  return result;
};

const readLegacyPreferences = async (BrowserWindow, session, url) => {
  // Serve an empty document at the previous address so it can read that
  // origin's storage. Intercept only this window's navigation.
  const window = new BrowserWindow({
    show: false,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const inspector = window.webContents.debugger;
  const deadline = setTimeout(() => window.destroy(), 5000);
  try {
    inspector.attach("1.3");
    inspector.on("message", (_event, method, { request, requestId }) => {
      if (method !== "Fetch.requestPaused") return;
      if (request.url !== url) {
        void inspector.sendCommand("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => {});
        return;
      }
      void inspector.sendCommand("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "Content-Type", value: "text/html; charset=utf-8" },
          { name: "Content-Security-Policy", value: "default-src 'none'" },
          { name: "Cache-Control", value: "no-store" },
        ],
        body: Buffer.from("<!doctype html><title>PageDock settings migration</title>").toString("base64"),
      }).catch(() => {
        if (!window.isDestroyed()) window.webContents.stop();
      });
    });
    await inspector.sendCommand("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" }] });
    await window.loadURL(url);
    const keys = [...Object.values(LEGACY_KEYS), LEGACY_THEME_KEY];
    const saved = await window.webContents.executeJavaScript(
      `Object.fromEntries(${JSON.stringify(keys)}.map((key) => [key, localStorage.getItem(key)]))`,
    );
    const preferences = Object.fromEntries(Object.entries(LEGACY_KEYS).map(([name, key]) => [name, saved[key]]));
    if (!VALID_VALUES.theme.includes(preferences.theme)) {
      if (saved[LEGACY_THEME_KEY] === "true") preferences.theme = "dark";
      if (saved[LEGACY_THEME_KEY] === "false") preferences.theme = "light";
    }
    preferences.epubZoom = Number(preferences.epubZoom);
    return cleanPreferences(preferences);
  } finally {
    clearTimeout(deadline);
    if (!window.isDestroyed()) window.destroy();
  }
};

const createSettings = (directory, development) => {
  const file = path.join(directory, "settings.json");
  const preferencesKey = development ? "developmentPreferences" : "preferences";
  const migrationKey = development ? "developmentPreferencesMigrated" : "preferencesMigrated";

  const read = () => {
    try {
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      return isObject(settings) ? settings : {};
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Could not read settings:", error.message);
      return {};
    }
  };

  const write = (settings) => {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  };

  return {
    getShortcut: () => read().toggleShortcut,
    saveShortcut: (toggleShortcut) => write({ ...read(), toggleShortcut }),
    getPreferences: () => ({ ...DEFAULT_PREFERENCES, ...cleanPreferences(read()[preferencesKey]) }),
    updatePreferences: (patch) => {
      if (!isObject(patch)) throw new TypeError("Invalid preferences update.");
      const accepted = cleanPreferences(patch);
      if (Object.keys(accepted).length !== Object.keys(patch).length) {
        throw new TypeError("Invalid reader preference.");
      }
      if (!Object.keys(accepted).length) return;
      const settings = read();
      write({ ...settings, [preferencesKey]: { ...cleanPreferences(settings[preferencesKey]), ...accepted } });
    },
    migratePreferences: async (BrowserWindow, session, url) => {
      if (read()[migrationKey] === true) return;
      const legacy = await readLegacyPreferences(BrowserWindow, session, url);
      const latest = read();
      write({
        ...latest,
        [preferencesKey]: { ...legacy, ...cleanPreferences(latest[preferencesKey]) },
        [migrationKey]: true,
      });
    },
  };
};

module.exports = { createSettings };
