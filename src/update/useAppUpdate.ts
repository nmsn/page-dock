import { useCallback, useEffect, useState } from "react";

const IDLE_STATE: PageDockUpdateState = { status: "idle" };

export default function useAppUpdate() {
  const [state, setState] = useState<PageDockUpdateState>(IDLE_STATE);

  useEffect(() => {
    let isMounted = true;
    let hasEvent = false;
    window.pageDock.getUpdateState().then((initial) => {
      if (isMounted && !hasEvent) setState(initial);
    }).catch(() => {});
    const unsubscribe = window.pageDock.onUpdateState((next) => {
      hasEvent = true;
      setState(next);
    });
    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const check = useCallback(async () => {
    try {
      setState(await window.pageDock.checkForUpdates());
    } catch {
      // Failures reach the UI through the updater state instead.
    }
  }, []);

  const install = useCallback(() => window.pageDock.installUpdate().catch(() => undefined), []);

  return { state, check, install };
}

export const getUpdateAction = (state: PageDockUpdateState) => {
  switch (state.status) {
    case "unavailable":
      return null;
    case "checking":
      return { label: "检查中…", disabled: true, primary: false, run: undefined };
    case "downloading":
      return { label: `下载 ${state.percent}%`, disabled: true, primary: false, run: undefined };
    case "downloaded":
      return { label: "重启更新", disabled: false, primary: true, run: "install" as const };
    default:
      return { label: "检查更新", disabled: false, primary: false, run: "check" as const };
  }
};

export const getUpdateStatus = (state: PageDockUpdateState) => {
  switch (state.status) {
    case "up-to-date":
      return "已是最新版本。";
    case "downloaded":
      return `新版本 ${state.version} 已下载，重启后生效。`;
    case "error":
      return state.message;
    default:
      return "";
  }
};
