const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } = require("electron");
const LibraryDatabase = require("./database.cjs");
const execFileAsync = promisify(execFile);
const OCR_LANGUAGE_MODES = new Set(["zh-Hans", "en-US", "mixed"]);
const OCR_ENGINE_VERSION = "vision-1";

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
let registeredToggleShortcut = DEFAULT_TOGGLE_SHORTCUT;
let windowStatePath;
let settingsFilePath;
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

const registerToggleShortcut = (accelerator) => {
  if (toggleShortcutRegistered && accelerator === registeredToggleShortcut) return true;
  let didRegister = false;
  try {
    didRegister = globalShortcut.register(accelerator, toggleReaderVisibility);
  } catch {
    return false;
  }
  if (!didRegister) return false;
  if (toggleShortcutRegistered) globalShortcut.unregister(registeredToggleShortcut);
  registeredToggleShortcut = accelerator;
  toggleShortcutRegistered = true;
  return true;
};

const persistToggleShortcut = () => {
  if (!settingsFilePath) return;
  try {
    fs.writeFileSync(settingsFilePath, JSON.stringify({ toggleShortcut: registeredToggleShortcut }), "utf8");
  } catch (error) {
    console.warn("Could not save shortcut preference:", error.message);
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

const normalizeOcrResponse = (raw) => {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.lines) || raw.lines.length > 5000) {
    throw new Error("OCR helper returned an invalid response.");
  }
  const lines = raw.lines.flatMap((line) => {
    if (!line || typeof line.text !== "string" || line.text.length === 0 || line.text.length > 4096) {
      return [];
    }
    const box = line.boundingBox;
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return [];
    const x = Math.min(1, Math.max(0, box.x));
    const y = Math.min(1, Math.max(0, box.y));
    const width = Math.min(1 - x, Math.max(0, box.width));
    const height = Math.min(1 - y, Math.max(0, box.height));
    return [{
      text: line.text,
      confidence: Number.isFinite(line.confidence)
        ? Math.min(1, Math.max(0, line.confidence))
        : 0,
      boundingBox: { x, y, width, height },
    }];
  });
  return { text: lines.map((line) => line.text).join("\n"), lines };
};

const runVisionOcr = async (request) => {
  if (process.platform !== "darwin") throw new Error("Local Vision OCR is only available on macOS.");
  if (!request || typeof request !== "object") throw new TypeError("Invalid OCR request.");
  const { bookId, page, language, imageData } = request;
  if (typeof bookId !== "string" || bookId !== activeBookId) throw new TypeError("Invalid OCR book identifier.");
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new TypeError("Invalid OCR page number.");
  if (!OCR_LANGUAGE_MODES.has(language)) throw new TypeError("Unsupported OCR language.");
  const book = database.getBook(bookId);
  if (!book || book.format !== "PDF" || book.availability !== "available") {
    throw new Error("OCR requires an available PDF in the local library.");
  }
  const stat = await fs.promises.stat(book.path);
  const fileVersion = `${stat.size}:${Math.floor(stat.mtimeMs)}`;
  const cached = database.getOcrPageCache(bookId, page, language, fileVersion, OCR_ENGINE_VERSION);
  if (cached) return { ...cached, cached: true };
  if (imageData === undefined) return { needsImage: true };
  if (!(imageData instanceof Uint8Array) || imageData.byteLength < 16 || imageData.byteLength > 20 * 1024 * 1024) {
    throw new TypeError("Invalid OCR image payload.");
  }

  const signature = Buffer.from(imageData.buffer, imageData.byteOffset, imageData.byteLength);
  const isPng = signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
  if (!isPng && !isJpeg) throw new TypeError("OCR input must be a PNG or JPEG image.");

  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, "native/vision-ocr/page-dock-ocr")
    : path.join(app.getAppPath(), "native/vision-ocr/build/page-dock-ocr");
  if (!fs.existsSync(helperPath)) throw new Error("Vision OCR helper is missing; run npm run build:ocr.");
  const tempPath = path.join(os.tmpdir(), `page-dock-ocr-${process.pid}-${randomUUID()}.${isPng ? "png" : "jpg"}`);
  try {
    await fs.promises.writeFile(tempPath, signature, { mode: 0o600 });
    const { stdout } = await execFileAsync(helperPath, [tempPath, language], {
      timeout: 120000,
      maxBuffer: 5 * 1024 * 1024,
    });
    const result = normalizeOcrResponse(JSON.parse(stdout));
    database.saveOcrPageCache(bookId, page, language, fileVersion, OCR_ENGINE_VERSION, result);
    return { ...result, cached: false };
  } finally {
    await fs.promises.rm(tempPath, { force: true }).catch(() => {});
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
  toggleShortcut: registeredToggleShortcut,
}));

ipcMain.handle("window:toggle-visibility", (event) => {
  assertReaderSender(event);
  toggleReaderVisibility();
});

ipcMain.handle("library:get-state", (event) => {
  assertLibrarySender(event);
  return { books: database.listBooks(), roots: database.listRoots() };
});

ipcMain.handle("settings:set-toggle-shortcut", (event, accelerator) => {
  assertLibrarySender(event);
  if (
    typeof accelerator !== "string" ||
    accelerator.length < 3 ||
    accelerator.length > 80 ||
    /\s/.test(accelerator) ||
    accelerator.split("+").some((part) => part.length === 0)
  ) {
    throw new TypeError("Invalid shortcut accelerator.");
  }
  if (!registerToggleShortcut(accelerator)) {
    return {
      ok: false,
      shortcut: registeredToggleShortcut,
      error: "快捷键无效，或已被其他应用占用。",
    };
  }
  persistToggleShortcut();
  return { ok: true, shortcut: registeredToggleShortcut };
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

ipcMain.handle("reader:run-ocr", (event, request) => {
  assertReaderSender(event);
  return runVisionOcr(request);
});

app.whenReady().then(() => {
  const userDataPath = app.getPath("userData");
  fs.mkdirSync(userDataPath, { recursive: true });
  windowStatePath = path.join(userDataPath, "page-dock-window.json");
  settingsFilePath = path.join(userDataPath, "settings.json");
  database = new LibraryDatabase(path.join(userDataPath, "page-dock.db"));
  let savedShortcut = DEFAULT_TOGGLE_SHORTCUT;
  try {
    const settings = JSON.parse(fs.readFileSync(settingsFilePath, "utf8"));
    if (typeof settings.toggleShortcut === "string") savedShortcut = settings.toggleShortcut;
  } catch {}
  if (!registerToggleShortcut(savedShortcut) && !registerToggleShortcut(DEFAULT_TOGGLE_SHORTCUT)) {
    console.warn("Could not register the global reader shortcut.");
  }
  createLibraryWindow();

  app.on("activate", () => {
    if (!libraryWindow || libraryWindow.isDestroyed()) createLibraryWindow();
    else libraryWindow.show();
  });
});

app.on("will-quit", () => {
  persistWindowState();
  if (toggleShortcutRegistered) globalShortcut.unregister(registeredToggleShortcut);
  database?.close();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
