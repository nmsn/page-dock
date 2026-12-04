const { contextBridge, ipcRenderer } = require("electron");

const INVOKE_CHANNELS = new Set(["app:get-info", "window:toggle-visibility"]);

const invoke = (channel, ...args) => {
  if (!INVOKE_CHANNELS.has(channel)) {
    throw new Error(`IPC channel is not allowed: ${channel}`);
  }
  return ipcRenderer.invoke(channel, ...args);
};

contextBridge.exposeInMainWorld("pageDock", {
  getAppInfo: () => invoke("app:get-info"),
  toggleVisibility: () => invoke("window:toggle-visibility"),
});
