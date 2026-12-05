const { contextBridge, ipcRenderer } = require("electron");

const INVOKE_CHANNELS = new Set([
  "app:get-info",
  "settings:set-toggle-shortcut",
  "window:toggle-visibility",
  "library:get-state",
  "library:choose-files",
  "library:choose-folders",
  "library:refresh",
  "library:relocate-book",
  "library:open-book",
  "library:show",
  "reader:get-current-book",
  "reader:load-book",
  "reader:save-position",
  "reader:run-ocr",
]);
const EVENT_CHANNELS = new Set(["book:open"]);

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

contextBridge.exposeInMainWorld("pageDock", {
  getAppInfo: () => invoke("app:get-info"),
  setToggleShortcut: (accelerator) => invoke("settings:set-toggle-shortcut", accelerator),
  toggleVisibility: () => invoke("window:toggle-visibility"),
  getLibraryState: () => invoke("library:get-state"),
  chooseFiles: () => invoke("library:choose-files"),
  chooseFolders: () => invoke("library:choose-folders"),
  refreshLibrary: () => invoke("library:refresh"),
  relocateBook: (bookId) => invoke("library:relocate-book", bookId),
  openBook: (bookId) => invoke("library:open-book", bookId),
  showLibrary: () => invoke("library:show"),
  getCurrentBook: () => invoke("reader:get-current-book"),
  loadBook: (bookId) => invoke("reader:load-book", bookId),
  savePosition: (bookId, locator) => invoke("reader:save-position", bookId, locator),
  runOcr: (request) => invoke("reader:run-ocr", request),
  onBookOpen: (callback) => on("book:open", callback),
});
