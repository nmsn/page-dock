type ReaderProgressBarProps = {
  leadingLabel: string;
  progress: number;
  trailingLabel: string;
  accessibleLabel: string;
  onChange?: (progress: number) => void;
  disabled?: boolean;
};

export default function ReaderProgressBar({
  leadingLabel,
  progress,
  trailingLabel,
  accessibleLabel,
  onChange,
  disabled = false,
}: ReaderProgressBarProps) {
  const value = Math.max(0, Math.min(100, progress));

  return (
    <div className="reader-overlay reader-bottom-overlay" role="group" aria-label={accessibleLabel}>
      <div className="reader-bottom-panel">
        <span className="reader-location">{leadingLabel}</span>
        <div className="reader-progress-track">
          <div className="reader-progress-fill" style={{ width: `${value}%` }} />
          <span className="reader-progress-knob" style={{ left: `${value}%` }} aria-hidden="true" />
          {onChange && (
            <input
              className="reader-progress-input"
              type="range"
              min="0"
              max="100"
              step="1"
              value={value}
              aria-label={accessibleLabel}
              aria-valuetext={`${Math.round(value)}%`}
              disabled={disabled}
              onChange={(event) => onChange(Number(event.currentTarget.value))}
            />
          )}
        </div>
        <span className="reader-progress-percent">{trailingLabel}</span>
      </div>
    </div>
  );
}
