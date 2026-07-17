import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { openInSystem } from "../../lib/ipc";
import { PreviewDialogShell } from "./common/PreviewDialogShell";

export default function VideoPreviewDialog({
  isOpen,
  onOpenChange,
  videoSrc,
  systemFilePath,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  videoSrc: string;
  systemFilePath?: string;
}) {
  const { t } = useI18n();
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLoadError(null);
    }
  }, [isOpen, videoSrc]);

  const handleOpenInSystem = async () => {
    if (!systemFilePath) return;
    try {
      await openInSystem(systemFilePath);
      onOpenChange(false);
    } catch {
      setLoadError(t("previewDialog.openInSystemError"));
    }
  };

  if (!videoSrc) return null;

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      {loadError ?
        <div className="flex flex-col items-center gap-2 rounded-2xl perfect-flat bg-surface p-4 max-w-md">
          <p className="text-xs text-foreground">{loadError}</p>
          {systemFilePath && (
            <button
              type="button"
              onClick={handleOpenInSystem}
              className="rounded-xl bg-destructive/60 p-4 text-background hover:bg-destructive transition-colors duration-200"
            >
              {t("previewDialog.openInSystem")}
            </button>
          )}
        </div>
      : <div className="relative max-h-[90vh] max-w-[90vw] rounded-2xl overflow-hidden">
          <video
            src={videoSrc}
            controls
            autoPlay
            playsInline
            aria-label={t("previewDialog.videoPlayer")}
            className="max-h-[90vh] max-w-[90vw] perfect-flat"
            onError={() => setLoadError(t("previewDialog.videoLoadError"))}
          />
        </div>
      }
    </PreviewDialogShell>
  );
}
