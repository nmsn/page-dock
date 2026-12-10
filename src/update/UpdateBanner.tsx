import { useState } from "react";
import useAppUpdate from "./useAppUpdate";

export default function UpdateBanner() {
  const { state, install } = useAppUpdate();
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  if (state.status !== "downloaded" || dismissedVersion === state.version) return null;

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span>新版本 {state.version} 已就绪</span>
      <button className="ui-button ui-button-primary" type="button" onClick={install}>重启更新</button>
      <button
        className="ui-button icon-button"
        type="button"
        aria-label="稍后提醒"
        onClick={() => setDismissedVersion(state.version)}
      >
        ×
      </button>
    </div>
  );
}
