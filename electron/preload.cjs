const { contextBridge, ipcRenderer } = require("electron");

const INVOKE_CHANNELS = new Set([
  "app:get-info",
  "settings:get-preferences",
  "settings:update-preferences",
  "settings:set-toggle-shortcut",
  "window:toggle-visibility",
  "library:get-state",
  "library:choose-files",
  "library:choose-folders",
  "library:refresh",
  "library:relocate-book",
  "library:show-book-menu",
  "library:open-book",
  "library:show",
  "reader:get-current-book",
  "reader:save-position",
  "reader:get-epub-locations",
  "reader:save-epub-locations",
  "reader:run-ocr",
  "update:get-state",
  "update:check",
  "update:install",
]);
const EVENT_CHANNELS = new Set(["view:change", "update:state", "library:book-removed"]);
const SEND_CHANNELS = new Set(["window:edge-pointer-enter", "window:edge-pointer-leave"]);

const invoke = (channel, ...args) => {
  if (!INVOKE_CHANNELS.has(channel)) {
    throw new Error(`IPC channel is not allowed: ${channel}`);
  }
  return ipcRenderer.invoke(channel, ...args);
};

const on = (channel, callback) => {
  if (!EVENT_CHANNELS.has(channel)) {
    throw new Error(`IPC event is not allowed: ${channel}`);
  }
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const send = (channel) => {
  if (!SEND_CHANNELS.has(channel)) {
    throw new Error(`IPC channel is not allowed: ${channel}`);
  }
  ipcRenderer.send(channel);
};

contextBridge.exposeInMainWorld("pageDock", {
  getAppInfo: () => invoke("app:get-info"),
  getPreferences: () => invoke("settings:get-preferences"),
  updatePreferences: (patch) => invoke("settings:update-preferences", patch),
  setToggleShortcut: (accelerator) => invoke("settings:set-toggle-shortcut", accelerator),
  toggleVisibility: () => invoke("window:toggle-visibility"),
  edgePointerEnter: () => send("window:edge-pointer-enter"),
  edgePointerLeave: () => send("window:edge-pointer-leave"),
  getLibraryState: () => invoke("library:get-state"),
  chooseFiles: () => invoke("library:choose-files"),
  chooseFolders: () => invoke("library:choose-folders"),
  refreshLibrary: () => invoke("library:refresh"),
  relocateBook: (bookId) => invoke("library:relocate-book", bookId),
  showBookMenu: (bookId) => invoke("library:show-book-menu", bookId),
  onBookRemoved: (callback) => on("library:book-removed", callback),
  openBook: (bookId) => invoke("library:open-book", bookId),
  showLibrary: () => invoke("library:show"),
  getCurrentBook: () => invoke("reader:get-current-book"),
  savePosition: (bookId, locator) => invoke("reader:save-position", bookId, locator),
  getEpubLocations: (bookId, fileVersion) => invoke("reader:get-epub-locations", bookId, fileVersion),
  saveEpubLocations: (bookId, fileVersion, locations) => invoke("reader:save-epub-locations", bookId, fileVersion, locations),
  runOcr: (request) => invoke("reader:run-ocr", request),
  onViewChange: (callback) => on("view:change", callback),
  getUpdateState: () => invoke("update:get-state"),
  checkForUpdates: () => invoke("update:check"),
  installUpdate: () => invoke("update:install"),
  onUpdateState: (callback) => on("update:state", callback),
});
