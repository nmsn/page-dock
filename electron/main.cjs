const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, globalShortcut, ipcMain, screen } = require("electron");

const DEV_SERVER_URL = "http://127.0.0.1:5173";
const DEFAULT_TOGGLE_SHORTCUT = "Alt+Shift+R";
const SNAP_DISTANCE = 24;
const CORNER_INSET = 12;
const VALID_CORNERS = new Set(["top-left", "top-right", "bottom-left", "bottom-right"]);

let readerWindow;
let toggleShortcutRegistered = false;
let windowStatePath;
let snappedCorner = null;
let moveTimer;
let resizeTimer;
let persistTimer;

const toggleReaderVisibility = () => {
  if (!readerWindow || readerWindow.isDestroyed()) return;
  if (readerWindow.isVisible()) {
    readerWindow.hide();
  } else {
    readerWindow.show();
    readerWindow.focus();
  }
};

const getCornerBounds = (bounds, workArea, corner) => {
  const positions = {
    "top-left": {
      x: workArea.x + CORNER_INSET,
      y: workArea.y + CORNER_INSET,
    },
    "top-right": {
      x: workArea.x + workArea.width - bounds.width - CORNER_INSET,
      y: workArea.y + CORNER_INSET,
    },
    "bottom-left": {
      x: workArea.x + CORNER_INSET,
      y: workArea.y + workArea.height - bounds.height - CORNER_INSET,
    },
    "bottom-right": {
      x: workArea.x + workArea.width - bounds.width - CORNER_INSET,
      y: workArea.y + workArea.height - bounds.height - CORNER_INSET,
    },
  };
  return { ...bounds, ...positions[corner] };
};

const clampBoundsToWorkArea = (bounds, workArea) => {
  const width = Math.min(Math.max(bounds.width, 320), workArea.width);
  const height = Math.min(Math.max(bounds.height, 360), workArea.height);
  return {
    width,
    height,
    x: Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width),
    y: Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height),
  };
};

const readWindowState = () => {
  if (!windowStatePath || !fs.existsSync(windowStatePath)) return null;
  try {
    const state = JSON.parse(fs.readFileSync(windowStatePath, "utf8"));
    if (
      !state ||
      ![state.x, state.y, state.width, state.height].every(Number.isFinite)
    ) {
      return null;
    }
    return {
      x: state.x,
      y: state.y,
      width: state.width,
      height: state.height,
      corner: VALID_CORNERS.has(state.corner) ? state.corner : null,
    };
  } catch {
    return null;
  }
};

const persistWindowState = () => {
  if (!readerWindow || readerWindow.isDestroyed() || !windowStatePath) return;
  try {
    fs.writeFileSync(
      windowStatePath,
      JSON.stringify({ ...readerWindow.getBounds(), corner: snappedCorner }),
      "utf8",
    );
  } catch (error) {
    console.warn("Could not save reader window state:", error.message);
  }
};

const schedulePersist = () => {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistWindowState, 250);
};

const findNearbyCorner = (bounds, workArea) => {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const corner of VALID_CORNERS) {
    const target = getCornerBounds(bounds, workArea, corner);
    const dx = Math.abs(bounds.x - target.x);
    const dy = Math.abs(bounds.y - target.y);
    const distance = dx + dy;
    if (dx <= SNAP_DISTANCE && dy <= SNAP_DISTANCE && distance < nearestDistance) {
      nearest = { corner, target };
      nearestDistance = distance;
    }
  }
  return nearest;
};

const scheduleMoveHandling = () => {
  if (moveTimer) clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!readerWindow || readerWindow.isDestroyed()) return;
    const bounds = readerWindow.getBounds();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    const snap = findNearbyCorner(bounds, workArea);
    snappedCorner = snap?.corner || null;
    if (snap && (bounds.x !== snap.target.x || bounds.y !== snap.target.y)) {
      readerWindow.setBounds(snap.target);
    }
    schedulePersist();
  }, 140);
};

const scheduleResizeHandling = () => {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!readerWindow || readerWindow.isDestroyed()) return;
    const bounds = readerWindow.getBounds();
    if (snappedCorner) {
      const workArea = screen.getDisplayMatching(bounds).workArea;
      const target = getCornerBounds(bounds, workArea, snappedCorner);
      if (bounds.x !== target.x || bounds.y !== target.y) {
        readerWindow.setBounds(target);
      }
    }
    schedulePersist();
  }, 120);
};

const createReaderWindow = () => {
  const saved = readWindowState();
  const reference = saved || { x: 0, y: 0, width: 480, height: 680 };
  const display = saved
    ? screen.getDisplayMatching(reference)
    : screen.getPrimaryDisplay();
  const bounds = clampBoundsToWorkArea(reference, display.workArea);
  snappedCorner = saved?.corner || null;
  const initialBounds = snappedCorner
    ? getCornerBounds(bounds, display.workArea, snappedCorner)
    : bounds;

  readerWindow = new BrowserWindow({
    title: "PageDock",
    ...initialBounds,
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
  readerWindow.on("move", scheduleMoveHandling);
  readerWindow.on("resize", scheduleResizeHandling);
  readerWindow.on("close", () => {
    if (moveTimer) clearTimeout(moveTimer);
    if (resizeTimer) clearTimeout(resizeTimer);
    if (persistTimer) clearTimeout(persistTimer);
    persistWindowState();
  });
  readerWindow.on("closed", () => {
    readerWindow = undefined;
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    readerWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else if (app.isPackaged) {
    readerWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  } else {
    readerWindow.loadURL(DEV_SERVER_URL);
  }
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
  windowStatePath = path.join(app.getPath("userData"), "page-dock-window.json");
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
  persistWindowState();
  if (toggleShortcutRegistered) {
    globalShortcut.unregister(DEFAULT_TOGGLE_SHORTCUT);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
