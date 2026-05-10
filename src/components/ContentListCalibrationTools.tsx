import React from "react";
import { useI18n } from "../i18n";

export interface ContentListCalibrationMetrics {
  containerHeight: number;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
  availableHeight: number;
  listHeight: number;
  actualBottomGap: number;
}

interface ContentListCalibrationPanelProps {
  targetBottomGap: number;
  onTargetBottomGapChange: (value: number) => void;
  onReset: () => void;
  showOverlay: boolean;
  onToggleOverlay: (show: boolean) => void;
  metrics: ContentListCalibrationMetrics;
}

interface ContentListCalibrationOverlayProps {
  metrics: ContentListCalibrationMetrics;
}

export const ContentListCalibrationPanel: React.FC<ContentListCalibrationPanelProps> = ({
  targetBottomGap,
  onTargetBottomGapChange,
  onReset,
  showOverlay,
  onToggleOverlay,
  metrics,
}) => {
  const { t } = useI18n();

  return (
    <div className="fixed bottom-4 left-4 z-30 w-80 rounded-xl border border-border/20 bg-background/95 backdrop-blur-sm p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">{t("calibration.title")}</h2>
        <span className="text-[11px] text-foreground-variant">{t("calibration.shortcut")}</span>
      </div>

      <div className="mt-3">
        <label className="block text-xs text-foreground-variant mb-1">
          {t("calibration.targetBottomGap")}: {targetBottomGap}px
        </label>
        <input
          type="range"
          min={-24}
          max={64}
          step={1}
          value={targetBottomGap}
          onChange={(event) => onTargetBottomGapChange(Number(event.target.value))}
          className="w-full accent-secondary"
        />
      </div>

      <label className="mt-3 flex items-center gap-2 text-xs text-foreground">
        <input
          type="checkbox"
          checked={showOverlay}
          onChange={(event) => onToggleOverlay(event.target.checked)}
          className="accent-secondary"
        />
        {t("calibration.showOverlay")}
      </label>

      <div className="mt-3 grid grid-cols-2 gap-y-1 text-xs">
        <span className="text-foreground-variant">{t("calibration.containerHeight")}</span>
        <span className="text-right tabular-nums text-foreground">
          {Math.round(metrics.containerHeight)}px
        </span>
        <span className="text-foreground-variant">{t("calibration.availableHeight")}</span>
        <span className="text-right tabular-nums text-foreground">
          {Math.round(metrics.availableHeight)}px
        </span>
        <span className="text-foreground-variant">{t("calibration.listHeight")}</span>
        <span className="text-right tabular-nums text-foreground">
          {Math.round(metrics.listHeight)}px
        </span>
        <span className="text-foreground-variant">{t("calibration.bottomGap")}</span>
        <span className="text-right tabular-nums text-foreground">
          {Math.round(metrics.actualBottomGap)}px
        </span>
      </div>

      <div className="mt-3 pt-3 border-t border-border/20">
        <button
          type="button"
          onClick={onReset}
          className="text-xs px-2 py-1 rounded-md bg-surface text-foreground hover:bg-surface/80 transition-colors duration-200 perfect-flat"
        >
          {t("calibration.reset")}
        </button>
      </div>
    </div>
  );
};

export const ContentListCalibrationOverlay: React.FC<ContentListCalibrationOverlayProps> = ({
  metrics,
}) => {
  const clampedAvailableHeight = Math.max(0, metrics.availableHeight);
  const clampedListHeight = Math.max(0, Math.min(metrics.listHeight, clampedAvailableHeight));
  const bottomGapHeight = Math.max(0, clampedAvailableHeight - clampedListHeight);

  if (clampedAvailableHeight <= 0) {
    return null;
  }

  const sharedHorizontalPosition = {
    left: `${metrics.paddingLeft}px`,
    right: `${metrics.paddingRight}px`,
  };

  return (
    <div className="absolute inset-0 pointer-events-none z-10" aria-hidden="true">
      {/* Available area after paddings */}
      <div
        className="absolute rounded-md border border-cyan-500/70"
        style={{
          ...sharedHorizontalPosition,
          top: `${metrics.paddingTop}px`,
          height: `${clampedAvailableHeight}px`,
        }}
      />

      {/* Actual list viewport area */}
      <div
        className="absolute rounded-md border border-amber-500/90"
        style={{
          ...sharedHorizontalPosition,
          top: `${metrics.paddingTop}px`,
          height: `${clampedListHeight}px`,
        }}
      />

      {/* Bottom gap area */}
      {bottomGapHeight > 0 && (
        <div
          className="absolute rounded-md border border-dashed border-rose-500/90 bg-rose-500/10"
          style={{
            ...sharedHorizontalPosition,
            top: `${metrics.paddingTop + clampedListHeight}px`,
            height: `${bottomGapHeight}px`,
          }}
        />
      )}
    </div>
  );
};
