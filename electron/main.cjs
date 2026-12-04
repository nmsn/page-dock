const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } = require("electron");
const LibraryDatabase = require("./database.cjs");

const DEV_SERVER_URL = "http://127.0.0.1:5173";
const DEFAULT_TOGGLE_SHORTCUT = "Alt+Shift+R";
const SNAP_DISTANCE = 24;
const CORNER_INSET = 12;
const VALID_CORNERS = new Set(["top-left", "top-right", "bottom-left", "bottom-right"]);

let database;
let libraryWindow;
let readerWindow;
let activeBookId;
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

const loadView = (browserWindow, view) => {
  if (process.env.VITE_DEV_SERVER_URL) {
    const url = new URL(process.env.VITE_DEV_SERVER_URL);
    url.searchParams.set("view", view);
    return browserWindow.loadURL(url.href);
  }
  if (app.isPackaged) {
    return browserWindow.loadFile(path.join(__dirname, "../dist/index.html"), {
      query: { view },
    });
  }
  const url = new URL(DEV_SERVER_URL);
  url.searchParams.set("view", view);
  return browserWindow.loadURL(url.href);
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
    if (!state || ![state.x, state.y, state.width, state.height].every(Number.isFinite)) {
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
      if (bounds.x !== target.x || bounds.y !== target.y) readerWindow.setBounds(target);
    }
    schedulePersist();
  }, 120);
};

const createLibraryWindow = () => {
  libraryWindow = new BrowserWindow({
    title: "PageDock Library",
    width: 920,
    height: 700,
    minWidth: 720,
    minHeight: 480,
    resizable: true,
    titleBarStyle: "hiddenInset",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  libraryWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void loadView(libraryWindow, "library");
  libraryWindow.on("closed", () => {
    libraryWindow = undefined;
  });
};

const createReaderWindow = () => {
  const saved = readWindowState();
  const reference = saved || { x: 0, y: 0, width: 480, height: 680 };
  const display = saved ? screen.getDisplayMatching(reference) : screen.getPrimaryDisplay();
  const bounds = clampBoundsToWorkArea(reference, display.workArea);
  snappedCorner = saved?.corner || null;
  const initialBounds = snappedCorner
    ? getCornerBounds(bounds, display.workArea, snappedCorner)
    : bounds;

  readerWindow = new BrowserWindow({
    title: "PageDock Reader",
    ...initialBounds,
    minWidth: 320,
    minHeight: 360,
    resizable: true,
    show: false,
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
    activeBookId = undefined;
  });
  readerWindow.once("ready-to-show", () => {
    readerWindow?.show();
  });
  void loadView(readerWindow, "reader");
};

const openReader = (bookId) => {
  const book = database.getBook(bookId);
  if (!book) throw new Error("Book not found in the library.");
  if (book.availability !== "available") throw new Error("This book file is missing.");
  activeBookId = book.id;
  database.markRead(book.id);

  if (!readerWindow || readerWindow.isDestroyed()) {
    createReaderWindow();
  } else {
    readerWindow.webContents.send("book:open", book.id);
    readerWindow.show();
    readerWindow.focus();
  }
  libraryWindow?.hide();
};

const assertLibrarySender = (event) => {
  if (!libraryWindow || event.sender !== libraryWindow.webContents) {
    throw new Error("Library IPC request came from an untrusted window.");
  }
};

const assertReaderSender = (event) => {
  if (!readerWindow || event.sender !== readerWindow.webContents) {
    throw new Error("Reader IPC request came from an untrusted window.");
  }
};

const readCurrentBook = async () => {
  if (!activeBookId) return null;
  const book = database.getBook(activeBookId);
  if (!book) return null;
  try {
    const stat = await fs.promises.stat(book.path);
    if (!stat.isFile()) throw new Error("Not a file.");
    const data = await fs.promises.readFile(book.path);
    return {
      book,
      data: new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)),
      locator: database.getPosition(book.id),
    };
  } catch {
    database.markMissing(book.id);
    return {
      book: database.getBook(book.id),
      data: null,
      locator: database.getPosition(book.id),
    };
  }
};

const normalizeLocator = (book, locator) => {
  if (!locator || typeof locator !== "object" || Array.isArray(locator)) {
    throw new TypeError("Invalid reading position.");
  }
  if (book.format === "PDF") {
    if (
      locator.format !== "pdf" ||
      !Number.isSafeInteger(locator.page) ||
      locator.page < 1 ||
      (locator.offset !== undefined && (!Number.isFinite(locator.offset) || locator.offset < 0)) ||
      (locator.zoom !== undefined && (!Number.isFinite(locator.zoom) || locator.zoom < 0.25 || locator.zoom > 5))
    ) {
      throw new TypeError("Invalid PDF reading position.");
    }
    return {
      format: "pdf",
      page: locator.page,
      ...(locator.offset === undefined ? {} : { offset: locator.offset }),
      ...(locator.zoom === undefined ? {} : { zoom: locator.zoom }),
    };
  }
  if (
    locator.format !== "epub" ||
    typeof locator.cfi !== "string" ||
    locator.cfi.length === 0 ||
    locator.cfi.length > 20000 ||
    (locator.href !== undefined && (typeof locator.href !== "string" || locator.href.length > 4096)) ||
    (locator.fraction !== undefined && (!Number.isFinite(locator.fraction) || locator.fraction < 0 || locator.fraction > 1))
  ) {
    throw new TypeError("Invalid EPUB reading position.");
  }
  return {
    format: "epub",
    cfi: locator.cfi,
    ...(locator.href === undefined ? {} : { href: locator.href }),
    ...(locator.fraction === undefined ? {} : { fraction: locator.fraction }),
  };
};

ipcMain.handle("app:get-info", () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
}));

ipcMain.handle("window:toggle-visibility", (event) => {
  assertReaderSender(event);
  toggleReaderVisibility();
});

ipcMain.handle("library:get-state", (event) => {
  assertLibrarySender(event);
  return { books: database.listBooks(), roots: database.listRoots() };
});

ipcMain.handle("library:choose-files", async (event) => {
  assertLibrarySender(event);
  const result = await dialog.showOpenDialog(libraryWindow, {
    title: "Add PDF or EPUB files",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "PDF and EPUB", extensions: ["pdf", "epub"] }],
  });
  if (result.canceled) return { addedOrUpdated: 0, books: database.listBooks() };
  return database.addFiles(result.filePaths);
});

ipcMain.handle("library:choose-folders", async (event) => {
  assertLibrarySender(event);
  const result = await dialog.showOpenDialog(libraryWindow, {
    title: "Add library folders",
    properties: ["openDirectory", "multiSelections"],
  });
  if (result.canceled) return { scannedFiles: 0, unavailableRoots: 0, books: database.listBooks() };
  return database.addRoots(result.filePaths);
});

ipcMain.handle("library:refresh", (event) => {
  assertLibrarySender(event);
  return database.refreshRoots();
});

ipcMain.handle("library:relocate-book", async (event, bookId) => {
  assertLibrarySender(event);
  if (typeof bookId !== "string" || bookId.length > 64) {
    throw new TypeError("Invalid book identifier.");
  }
  const book = database.getBook(bookId);
  if (!book) throw new Error("Book not found in the library.");
  const extension = book.format.toLowerCase();
  const result = await dialog.showOpenDialog(libraryWindow, {
    title: "Locate the missing book file",
    properties: ["openFile"],
    filters: [{ name: book.format, extensions: [extension] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { books: database.listBooks() };
  }
  await database.relocateBook(bookId, result.filePaths[0]);
  return { books: database.listBooks() };
});

ipcMain.handle("library:open-book", (event, bookId) => {
  assertLibrarySender(event);
  if (typeof bookId !== "string" || bookId.length > 64) {
    throw new TypeError("Invalid book identifier.");
  }
  openReader(bookId);
});

ipcMain.handle("library:show", (event) => {
  assertReaderSender(event);
  if (!libraryWindow || libraryWindow.isDestroyed()) createLibraryWindow();
  libraryWindow.show();
  libraryWindow.focus();
  readerWindow?.hide();
});

ipcMain.handle("reader:get-current-book", async (event) => {
  assertReaderSender(event);
  return readCurrentBook();
});

ipcMain.handle("reader:load-book", async (event, bookId) => {
  assertReaderSender(event);
  if (typeof bookId !== "string" || bookId.length > 64 || bookId !== activeBookId) {
    throw new TypeError("Invalid book identifier.");
  }
  return readCurrentBook();
});

ipcMain.handle("reader:save-position", (event, bookId, locator) => {
  assertReaderSender(event);
  if (typeof bookId !== "string" || bookId !== activeBookId) {
    throw new TypeError("Invalid book identifier.");
  }
  const book = database.getBook(bookId);
  if (!book) throw new Error("Book not found in the library.");
  database.savePosition(bookId, normalizeLocator(book, locator));
});

app.whenReady().then(() => {
  const userDataPath = app.getPath("userData");
  fs.mkdirSync(userDataPath, { recursive: true });
  windowStatePath = path.join(userDataPath, "page-dock-window.json");
  database = new LibraryDatabase(path.join(userDataPath, "page-dock.db"));
  createLibraryWindow();
  toggleShortcutRegistered = globalShortcut.register(
    DEFAULT_TOGGLE_SHORTCUT,
    toggleReaderVisibility,
  );

  if (!toggleShortcutRegistered) {
    console.warn(`Could not register global shortcut: ${DEFAULT_TOGGLE_SHORTCUT}`);
  }

  app.on("activate", () => {
    if (!libraryWindow || libraryWindow.isDestroyed()) createLibraryWindow();
    else libraryWindow.show();
  });
});

app.on("will-quit", () => {
  persistWindowState();
  if (toggleShortcutRegistered) globalShortcut.unregister(DEFAULT_TOGGLE_SHORTCUT);
  database?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
