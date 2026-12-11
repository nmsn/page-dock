const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { promisify } = require("node:util");
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, screen, session, shell } = require("electron");
const LibraryDatabase = require("./database.cjs");
const { createSettings } = require("./settings.cjs");
const { registerUpdater } = require("./updater.cjs");
const execFileAsync = promisify(execFile);
const OCR_LANGUAGE_MODES = new Set(["zh-Hans", "en-US", "mixed"]);
const OCR_ENGINE_VERSION = "vision-1";
const EPUB_INDEX_VERSION = "epub-1";

const LEGACY_DEV_URL = "http://127.0.0.1:5173/";
const RENDERER_FILE = path.join(__dirname, "../dist/index.html");
const DEFAULT_TOGGLE_SHORTCUT = "Alt+Shift+R";
const EDGE_SNAP_DISTANCE = 24;
const EDGE_REVEAL_SIZE = 16;
const EDGE_HIDE_DELAY = 400;
const VALID_EDGES = new Set(["left", "right"]);

let database;
let mainWindow;
let activeView = "library";
let activeBookId;
let toggleShortcutRegistered = false;
let registeredToggleShortcut = DEFAULT_TOGGLE_SHORTCUT;
let windowStatePath;
let settings;
let rendererUrl;
let dockedEdge = null;
let expandedDockBounds = null;
let edgeCollapsed = false;
let edgeHideTimer;
let ignoredMoveEventsUntil = 0;
let moveTimer;
let resizeTimer;
let persistTimer;
let pendingPersistWindow;
let noticesWindow;

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const toggleWindowVisibility = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearEdgeHideTimer();
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    if (edgeCollapsed) revealEdgeDock(mainWindow);
    mainWindow.show();
    mainWindow.focus();
    scheduleEdgeCollapseIfPointerOutside(mainWindow);
  }
};

const openNoticesWindow = () => {
  if (noticesWindow && !noticesWindow.isDestroyed()) {
    noticesWindow.focus();
    return;
  }

  const noticesPath = path.join(app.getAppPath(), "THIRD-PARTY-NOTICES.md");
  let notices;
  try {
    notices = fs.readFileSync(noticesPath, "utf8");
  } catch (error) {
    dialog.showErrorBox("Open Source Notices", `Could not read THIRD-PARTY-NOTICES.md:\n${error.message}`);
    return;
  }

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Open Source Notices</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; padding: 24px; background: #0c0d10; color: #e7e7eb; font: 13px/1.6 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; }
  </style>
</head>
<body><pre>${escapeHtml(notices)}</pre></body>
</html>`;

  noticesWindow = new BrowserWindow({
    width: 760,
    height: 680,
    title: "Open Source Notices",
    autoHideMenuBar: true,
    backgroundColor: "#0c0d10",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  noticesWindow.on("closed", () => {
    noticesWindow = undefined;
  });
  noticesWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
};

const createApplicationMenu = () => {
  const template = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "PageDock on GitHub",
          click: () => void shell.openExternal("https://github.com/nmsn/page-dock"),
        },
        {
          label: "Open Source Notices",
          click: () => openNoticesWindow(),
        },
        {
          label: "Report an Issue",
          click: () => void shell.openExternal("https://github.com/nmsn/page-dock/issues"),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

const syncWindowLevel = (browserWindow = mainWindow) => {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  if (activeView === "reader" || dockedEdge) browserWindow.setAlwaysOnTop(true, "floating");
  else browserWindow.setAlwaysOnTop(false);
};

const setActiveView = (view) => {
  activeView = view;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearEdgeHideTimer();
  if (edgeCollapsed) revealEdgeDock(mainWindow);
  syncWindowLevel(mainWindow);
  mainWindow.setTitle(view === "reader" ? "PageDock Reader" : "PageDock Library");
  mainWindow.webContents.send("view:change", view);
  scheduleEdgeCollapseIfPointerOutside(mainWindow);
};

const registerToggleShortcut = (accelerator) => {
  if (toggleShortcutRegistered && accelerator === registeredToggleShortcut) return true;
  let didRegister = false;
  try {
    didRegister = globalShortcut.register(accelerator, toggleWindowVisibility);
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
  try {
    settings.saveShortcut(registeredToggleShortcut);
  } catch (error) {
    console.warn("Could not save shortcut preference:", error.message);
  }
};

const getRendererUrl = () => {
  if (app.isPackaged) return pathToFileURL(RENDERER_FILE);
  if (!process.env.VITE_DEV_SERVER_URL) {
    throw new Error("No development server address. Start PageDock with pnpm run dev.");
  }
  const url = new URL(process.env.VITE_DEV_SERVER_URL);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new Error("The development server must be an HTTP address on 127.0.0.1.");
  }
  return url;
};

const loadView = (browserWindow, view) => {
  if (app.isPackaged) return browserWindow.loadFile(RENDERER_FILE, { query: { view } });
  const url = new URL(rendererUrl);
  url.searchParams.set("view", view);
  return browserWindow.loadURL(url.href);
};

const getDockedBounds = (bounds, workArea, edge) => ({
  ...bounds,
  x: edge === "left" ? workArea.x : workArea.x + workArea.width - bounds.width,
  y: Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - bounds.height),
});

const getCollapsedBounds = (bounds, workArea, edge) => ({
  ...bounds,
  x: edge === "left"
    ? workArea.x - bounds.width + EDGE_REVEAL_SIZE
    : workArea.x + workArea.width - EDGE_REVEAL_SIZE,
});

const clampBoundsToWorkArea = (bounds, workArea) => {
  const width = Math.min(Math.max(bounds.width, 360), workArea.width);
  const height = Math.min(Math.max(bounds.height, 480), workArea.height);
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
      edge: VALID_EDGES.has(state.edge) ? state.edge : null,
    };
  } catch {
    return null;
  }
};

const persistWindowState = (browserWindow) => {
  if (!browserWindow || browserWindow.isDestroyed() || !windowStatePath) return;
  try {
    const bounds = expandedDockBounds || browserWindow.getBounds();
    fs.writeFileSync(
      windowStatePath,
      JSON.stringify({ ...bounds, edge: dockedEdge }),
      "utf8",
    );
  } catch (error) {
    console.warn("Could not save reader window state:", error.message);
  }
};

const schedulePersist = (browserWindow) => {
  if (persistTimer) clearTimeout(persistTimer);
  pendingPersistWindow = browserWindow;
  persistTimer = setTimeout(() => persistWindowState(pendingPersistWindow), 250);
};

const findNearbyEdge = (bounds, workArea) => {
  const distances = {
    left: Math.abs(bounds.x - workArea.x),
    right: Math.abs(bounds.x + bounds.width - workArea.x - workArea.width),
  };
  const nearest = Object.entries(distances).sort((a, b) => a[1] - b[1])[0];
  return nearest[1] <= EDGE_SNAP_DISTANCE ? nearest[0] : null;
};

const clearEdgeHideTimer = () => {
  if (edgeHideTimer) clearTimeout(edgeHideTimer);
  edgeHideTimer = undefined;
};

const setWindowBounds = (browserWindow, bounds) => {
  ignoredMoveEventsUntil = Date.now() + 250;
  browserWindow.setBounds(bounds, process.platform === "darwin");
};

const collapseEdgeDock = (browserWindow) => {
  if (!dockedEdge || edgeCollapsed || !expandedDockBounds || !browserWindow || browserWindow.isDestroyed()) return;
  const workArea = screen.getDisplayMatching(expandedDockBounds).workArea;
  edgeCollapsed = true;
  setWindowBounds(browserWindow, getCollapsedBounds(expandedDockBounds, workArea, dockedEdge));
  persistWindowState(browserWindow);
};

const revealEdgeDock = (browserWindow) => {
  clearEdgeHideTimer();
  if (!dockedEdge || !edgeCollapsed || !expandedDockBounds || !browserWindow || browserWindow.isDestroyed()) return;
  edgeCollapsed = false;
  setWindowBounds(browserWindow, expandedDockBounds);
};

const scheduleEdgeCollapse = (browserWindow) => {
  clearEdgeHideTimer();
  if (!dockedEdge || edgeCollapsed) return;
  edgeHideTimer = setTimeout(() => collapseEdgeDock(browserWindow), EDGE_HIDE_DELAY);
};

const scheduleEdgeCollapseIfPointerOutside = (browserWindow) => {
  if (!dockedEdge || !expandedDockBounds) return;
  const point = screen.getCursorScreenPoint();
  const { x, y, width, height } = expandedDockBounds;
  if (point.x < x || point.x > x + width || point.y < y || point.y > y + height) {
    scheduleEdgeCollapse(browserWindow);
  }
};

const handleEdgePointerEnter = (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  revealEdgeDock(mainWindow);
};

const handleEdgePointerLeave = (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  scheduleEdgeCollapse(mainWindow);
};

const scheduleMoveHandling = (browserWindow) => {
  if (Date.now() < ignoredMoveEventsUntil || edgeCollapsed) return;
  if (moveTimer) clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!browserWindow || browserWindow.isDestroyed()) return;
    const bounds = browserWindow.getBounds();
    const workArea = screen.getDisplayMatching(bounds).workArea;
    const edge = findNearbyEdge(bounds, workArea);
    dockedEdge = edge;
    expandedDockBounds = edge ? getDockedBounds(bounds, workArea, edge) : null;
    if (edge && (bounds.x !== expandedDockBounds.x || bounds.y !== expandedDockBounds.y)) {
      setWindowBounds(browserWindow, expandedDockBounds);
    }
    if (edge) scheduleEdgeCollapseIfPointerOutside(browserWindow);
    else clearEdgeHideTimer();
    syncWindowLevel(browserWindow);
    schedulePersist(browserWindow);
  }, 180);
};

const scheduleResizeHandling = (browserWindow) => {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!browserWindow || browserWindow.isDestroyed()) return;
    const bounds = browserWindow.getBounds();
    if (dockedEdge && !edgeCollapsed) {
      const workArea = screen.getDisplayMatching(bounds).workArea;
      expandedDockBounds = getDockedBounds(bounds, workArea, dockedEdge);
      if (bounds.x !== expandedDockBounds.x || bounds.y !== expandedDockBounds.y) {
        setWindowBounds(browserWindow, expandedDockBounds);
      }
    }
    schedulePersist(browserWindow);
  }, 120);
};

const createMainWindow = (initialView = "library") => {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  activeView = initialView;

  const saved = readWindowState();
  const display = saved ? screen.getDisplayMatching(saved) : screen.getPrimaryDisplay();
  const bounds = saved ? clampBoundsToWorkArea(saved, display.workArea) : null;
  dockedEdge = bounds && saved?.edge ? saved.edge : null;
  const initialBounds = bounds
    ? (dockedEdge ? getDockedBounds(bounds, display.workArea, dockedEdge) : bounds)
    : {};
  expandedDockBounds = dockedEdge && bounds ? initialBounds : null;
  edgeCollapsed = false;
  mainWindow = new BrowserWindow({
    title: initialView === "reader" ? "PageDock Reader" : "PageDock Library",
    ...initialBounds,
    ...(bounds ? {} : { width: 480, height: 680 }),
    minWidth: 360,
    minHeight: 480,
    resizable: true,
    show: false,
    backgroundColor: "#0c0d10",
    alwaysOnTop: initialView === "reader" || Boolean(dockedEdge),
    titleBarStyle: "hiddenInset",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  syncWindowLevel(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.on("move", () => scheduleMoveHandling(mainWindow));
  mainWindow.on("will-move", () => {
    clearEdgeHideTimer();
    if (dockedEdge && !edgeCollapsed) {
      dockedEdge = null;
      expandedDockBounds = null;
    }
  });
  mainWindow.on("resize", () => scheduleResizeHandling(mainWindow));
  mainWindow.on("close", () => persistWindowState(mainWindow));
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    if (dockedEdge) scheduleEdgeCollapseIfPointerOutside(mainWindow);
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
    activeBookId = undefined;
    activeView = "library";
  });
  void loadView(mainWindow, initialView).catch((error) => {
    console.error("Could not load the PageDock interface:", error);
    app.exit(1);
  });
  return mainWindow;
};

const openReader = (bookId) => {
  const book = database.getBook(bookId);
  if (!book) throw new Error("Book not found in the library.");
  if (book.availability !== "available") throw new Error("This book file is missing.");
  activeBookId = book.id;
  database.markRead(book.id);

  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow("reader");
  else setActiveView("reader");
  mainWindow?.show();
  mainWindow?.focus();
};

const assertLibrarySender = (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || activeView !== "library") {
    throw new Error("Library IPC request came from an untrusted window.");
  }
};

const assertReaderSender = (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Reader IPC request came from an untrusted window.");
  }
};

const assertPreferencesSender = (event) => {
  assertReaderSender(event);
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Preferences require the main PageDock frame.");
  }
  const url = new URL(event.senderFrame.url);
  if (url.protocol !== rendererUrl.protocol || url.host !== rendererUrl.host || url.pathname !== rendererUrl.pathname) {
    throw new Error("Preferences request came from an untrusted page.");
  }
};

const readCurrentBook = async () => {
  if (!activeBookId) return null;
  const book = database.getBook(activeBookId);
  if (!book) return null;
  try {
    const stat = await fs.promises.stat(book.path);
    if (!stat.isFile()) {
      database.markMissing(book.id);
      return { book: database.getBook(book.id), data: null, locator: database.getPosition(book.id) };
    }
    const data = await fs.promises.readFile(book.path);
    database.updateFileStates([{ id: book.id, path: book.path, stat }]);
    return {
      book: database.getBook(book.id),
      data: new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)),
      locator: database.getPosition(book.id),
    };
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") database.markMissing(book.id);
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
  if (!fs.existsSync(helperPath)) throw new Error("Vision OCR helper is missing; run pnpm run build:ocr.");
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
      (locator.totalPages !== undefined && (!Number.isSafeInteger(locator.totalPages) || locator.totalPages < locator.page)) ||
      (locator.offset !== undefined && (!Number.isFinite(locator.offset) || locator.offset < 0)) ||
      (locator.zoom !== undefined && (!Number.isFinite(locator.zoom) || locator.zoom < 0.25 || locator.zoom > 5))
    ) {
      throw new TypeError("Invalid PDF reading position.");
    }
    return {
      format: "pdf",
      page: locator.page,
      ...(locator.totalPages === undefined ? {} : { totalPages: locator.totalPages }),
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
  toggleWindowVisibility();
});

ipcMain.on("window:edge-pointer-enter", handleEdgePointerEnter);
ipcMain.on("window:edge-pointer-leave", handleEdgePointerLeave);

ipcMain.handle("library:get-state", (event) => {
  assertLibrarySender(event);
  return { books: database.listBooks(), roots: database.listRoots() };
});

ipcMain.handle("settings:get-preferences", (event) => {
  assertPreferencesSender(event);
  return settings.getPreferences();
});

ipcMain.handle("settings:update-preferences", (event, patch) => {
  assertPreferencesSender(event);
  settings.updatePreferences(patch);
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
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Add PDF or EPUB files",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "PDF and EPUB", extensions: ["pdf", "epub"] }],
  });
  if (result.canceled) return { canceled: true, books: database.listBooks() };
  return database.addFiles(result.filePaths);
});

ipcMain.handle("library:choose-folders", async (event) => {
  assertLibrarySender(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Add library folders",
    properties: ["openDirectory", "multiSelections"],
  });
  if (result.canceled) return { canceled: true, books: database.listBooks() };
  return database.addRoots(result.filePaths);
});

ipcMain.handle("library:refresh", (event) => {
  assertLibrarySender(event);
  return database.refreshBooks();
});

ipcMain.handle("library:show-book-menu", (event, bookId) => {
  assertLibrarySender(event);
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("The book menu requires the main PageDock frame.");
  }
  if (typeof bookId !== "string" || bookId.length > 64) throw new TypeError("Invalid book identifier.");
  const book = database.getBook(bookId);
  if (!book) return;
  const window = mainWindow;

  const confirmRemoval = async () => {
    if (window.isDestroyed() || activeView !== "library") return;
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: `从书库移除「${book.title}」？`,
      detail: "这本书的阅读进度、OCR 结果和 EPUB 位置索引会被清除。原文件会留在原处。",
      buttons: ["取消", "移除"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1 || window.isDestroyed() || activeView !== "library") return;
    if (database.removeBook(book.id)) window.webContents.send("library:book-removed");
  };

  const menu = Menu.buildFromTemplate([{
    label: "从书库移除…",
    click: () => void confirmRemoval().catch((error) => {
      dialog.showErrorBox("无法移除书目", error.message);
    }),
  }]);
  menu.popup({ window });
});

ipcMain.handle("library:relocate-book", async (event, bookId) => {
  assertLibrarySender(event);
  if (typeof bookId !== "string" || bookId.length > 64) {
    throw new TypeError("Invalid book identifier.");
  }
  const book = database.getBook(bookId);
  if (!book) throw new Error("Book not found in the library.");
  const extension = book.format.toLowerCase();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Locate the missing book file",
    properties: ["openFile"],
    filters: [{ name: book.format, extensions: [extension] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true, books: database.listBooks() };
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
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow("library");
  else setActiveView("library");
  mainWindow?.show();
  mainWindow?.focus();
});

ipcMain.handle("reader:get-current-book", async (event) => {
  assertReaderSender(event);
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

const getEpubCacheVersion = (event, bookId, fileVersion) => {
  assertReaderSender(event);
  if (typeof bookId !== "string" || bookId !== activeBookId) return null;
  const book = database.getBook(bookId);
  if (book?.format !== "EPUB" || fileVersion !== `${book.size}:${book.modifiedAt}`) return null;
  return `${EPUB_INDEX_VERSION}:${fileVersion}`;
};

ipcMain.handle("reader:get-epub-locations", (event, bookId, fileVersion) => {
  const version = getEpubCacheVersion(event, bookId, fileVersion);
  return version ? database.getEpubLocations(bookId, version) : null;
});

ipcMain.handle("reader:save-epub-locations", (event, bookId, fileVersion, locationsJson) => {
  const version = getEpubCacheVersion(event, bookId, fileVersion);
  if (!version || typeof locationsJson !== "string" || locationsJson.length > 16 * 1024 * 1024) return;
  database.saveEpubLocations(bookId, version, locationsJson);
});

ipcMain.handle("reader:run-ocr", (event, request) => {
  assertReaderSender(event);
  return runVisionOcr(request);
});

app.whenReady().then(async () => {
  rendererUrl = getRendererUrl();
  const userDataPath = app.getPath("userData");
  fs.mkdirSync(userDataPath, { recursive: true });
  windowStatePath = path.join(userDataPath, "page-dock-window.json");
  settings = createSettings(userDataPath, !app.isPackaged);
  const legacyUrl = app.isPackaged ? rendererUrl.href : LEGACY_DEV_URL;
  await settings.migratePreferences(BrowserWindow, session.defaultSession, legacyUrl).catch((error) => {
    console.warn("Could not migrate reader preferences:", error.message);
  });
  database = new LibraryDatabase(path.join(userDataPath, "page-dock.db"));
  const configuredShortcut = settings.getShortcut();
  const savedShortcut = typeof configuredShortcut === "string" ? configuredShortcut : DEFAULT_TOGGLE_SHORTCUT;
  if (!registerToggleShortcut(savedShortcut) && !registerToggleShortcut(DEFAULT_TOGGLE_SHORTCUT)) {
    console.warn("Could not register the global reader shortcut.");
  }
  createApplicationMenu();
  createMainWindow();
  registerUpdater({
    assertTrustedSender: assertReaderSender,
    broadcast: (state) => mainWindow?.webContents.send("update:state", state),
  });

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
    else {
      if (edgeCollapsed) revealEdgeDock(mainWindow);
      mainWindow.show();
      scheduleEdgeCollapseIfPointerOutside(mainWindow);
    }
  });
}).catch((error) => {
  console.error("Could not start PageDock:", error.message);
  app.exit(1);
});

app.on("will-quit", () => {
  persistWindowState(mainWindow);
  if (toggleShortcutRegistered) globalShortcut.unregister(registeredToggleShortcut);
  database?.close();
});

app.on("window-all-closed", () => {
  if (database && process.platform !== "darwin") app.quit();
});
