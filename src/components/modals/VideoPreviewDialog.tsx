import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { openInSystem } from "../../lib/ipc";
import { PreviewDialogShell } from "./common/PreviewDialogShell";
import { ModalActions, ModalButton } from "./common/ModalTemplate";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";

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
        <div className="flex flex-col items-center gap-4 rounded-2xl perfect-flat bg-background p-4 max-w-lg">
          <p className="bg-destructive/20 rounded-xl p-4 text-xs text-destructive">{loadError}</p>
          {systemFilePath && (
            <ModalActions>
              <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={() => onOpenChange(false)}>
                {t("modalTemplate.close")}
              </ModalButton>
              <ModalButton variant="destructive" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleOpenInSystem}>
                {t("previewDialog.openInSystem")}
              </ModalButton>
            </ModalActions>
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
