interface PageDockAppInfo {
  name: string;
  version: string;
  platform: "darwin" | "win32" | "linux";
  arch: string;
}

interface Window {
  pageDock: {
    getAppInfo: () => Promise<PageDockAppInfo>;
    toggleVisibility: () => Promise<void>;
  };
}
