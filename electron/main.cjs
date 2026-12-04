const path = require("node:path");
const { app, BrowserWindow, globalShortcut, ipcMain } = require("electron");

const DEV_SERVER_URL = "http://127.0.0.1:5173";
const DEFAULT_TOGGLE_SHORTCUT = "Alt+Shift+R";

let readerWindow;
let toggleShortcutRegistered = false;

const toggleReaderVisibility = () => {
  if (!readerWindow || readerWindow.isDestroyed()) return;
  if (readerWindow.isVisible()) {
    readerWindow.hide();
  } else {
    readerWindow.show();
    readerWindow.focus();
  }
};

const createReaderWindow = () => {
  readerWindow = new BrowserWindow({
    title: "PageDock",
    width: 480,
    height: 680,
    minWidth: 320,
    minHeight: 360,
    resizable: true,
    alwaysOnTop: true,
    titleBarStyle: "hiddenInset",
    autoHideMenuBar: true,
    visibleOnAllWorkspaces: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  readerWindow.setAlwaysOnTop(true, "floating");
  readerWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  if (process.env.VITE_DEV_SERVER_URL) {
    readerWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (app.isPackaged) {
    readerWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  } else {
    readerWindow.loadURL(DEV_SERVER_URL);
  }

  readerWindow.on("closed", () => {
    readerWindow = undefined;
  });
};

ipcMain.handle("app:get-info", () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
}));

ipcMain.handle("window:toggle-visibility", () => {
  toggleReaderVisibility();
});

app.whenReady().then(() => {
  createReaderWindow();
  toggleShortcutRegistered = globalShortcut.register(
    DEFAULT_TOGGLE_SHORTCUT,
    toggleReaderVisibility,
  );

  if (!toggleShortcutRegistered) {
    console.warn(`Could not register global shortcut: ${DEFAULT_TOGGLE_SHORTCUT}`);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createReaderWindow();
    } else {
      readerWindow?.show();
      readerWindow?.focus();
    }
  });
});

app.on("will-quit", () => {
  if (toggleShortcutRegistered) {
    globalShortcut.unregister(DEFAULT_TOGGLE_SHORTCUT);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
