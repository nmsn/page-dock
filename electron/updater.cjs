const { app, ipcMain } = require("electron");

const INITIAL_CHECK_DELAY_MS = 15 * 1000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

const describeError = (error) => {
  const message = typeof error === "string" ? error : String(error?.message || error);
  if (/did not pass validation|code signature/i.test(message)) {
    return "更新包签名校验失败，未安装。";
  }
  if (/latest-mac\.yml|404|not found|cannot find/i.test(message)) {
    return "暂时无法获取更新信息。";
  }
  if (/net::ERR|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|timed out|offline|network/i.test(message)) {
    return "网络连接失败，请稍后再试。";
  }
  return "检查更新失败。";
};

const createPackagedUpdater = ({ assertTrustedSender, broadcast }) => {
  const { autoUpdater } = require("electron-updater");
  autoUpdater.logger = console;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  let state = { status: "idle" };
  let manualCheck = false;

  const setState = (next) => {
    state = next;
    broadcast(next);
  };

  autoUpdater.on("checking-for-update", () => setState({ status: "checking" }));
  autoUpdater.on("update-available", ({ version }) => {
    setState({ status: "downloading", version, percent: 0 });
  });
  autoUpdater.on("update-not-available", ({ version }) => {
    manualCheck = false;
    setState({ status: "up-to-date", version });
  });
  autoUpdater.on("download-progress", ({ percent }) => {
    if (state.status !== "downloading") return;
    const rounded = Math.min(100, Math.max(0, Math.floor(percent)));
    if (rounded !== state.percent) setState({ ...state, percent: rounded });
  });
  autoUpdater.on("update-downloaded", ({ version }) => {
    manualCheck = false;
    setState({ status: "downloaded", version });
  });
  autoUpdater.on("error", (error) => {
    // Background check failures stay quiet. Once an update has been offered or
    // downloaded, a failure means the user cannot install it, so it is reported.
    const report = manualCheck || state.status === "downloading" || state.status === "downloaded";
    manualCheck = false;
    setState(report ? { status: "error", message: describeError(error) } : { status: "idle" });
  });

  const check = async () => {
    if (state.status === "downloaded") return state;
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // The updater reports failures through its own error event.
    }
    return state;
  };

  setTimeout(() => void check(), INITIAL_CHECK_DELAY_MS);
  setInterval(() => void check(), CHECK_INTERVAL_MS);

  ipcMain.handle("update:get-state", (event) => {
    assertTrustedSender(event);
    return state;
  });
  ipcMain.handle("update:check", (event) => {
    assertTrustedSender(event);
    if (state.status !== "downloaded") manualCheck = true;
    return check();
  });
  ipcMain.handle("update:install", (event) => {
    assertTrustedSender(event);
    if (state.status !== "downloaded") throw new Error("No update is ready to install.");
    autoUpdater.quitAndInstall();
  });
};

const registerUnavailableUpdater = ({ assertTrustedSender }, reason) => {
  const state = { status: "unavailable", reason };
  ipcMain.handle("update:get-state", (event) => {
    assertTrustedSender(event);
    return state;
  });
  ipcMain.handle("update:check", (event) => {
    assertTrustedSender(event);
    return state;
  });
  ipcMain.handle("update:install", (event) => {
    assertTrustedSender(event);
    throw new Error("Updates are only available in the release build.");
  });
};

const registerUpdater = ({ assertTrustedSender, broadcast }) => {
  if (!app.isPackaged) return registerUnavailableUpdater({ assertTrustedSender }, "development");
  if (app.getName() === "page-dock-test") return registerUnavailableUpdater({ assertTrustedSender }, "test-build");
  createPackagedUpdater({ assertTrustedSender, broadcast });
};

module.exports = { registerUpdater };
