import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { openInSystem } from "../../lib/ipc";
import { PreviewDialogShell } from "./common/PreviewDialogShell";
import { ModalActions, ModalButton } from "./common/ModalTemplate";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";

export default function AudioPreviewDialog({
  isOpen,
  onOpenChange,
  audioSrc,
  systemFilePath,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  audioSrc: string;
  systemFilePath?: string;
}) {
  const { t } = useI18n();
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setLoadError(null);
    }
  }, [isOpen, audioSrc]);

  const handleOpenInSystem = async () => {
    if (!systemFilePath) return;
    try {
      await openInSystem(systemFilePath);
      onOpenChange(false);
    } catch {
      setLoadError(t("previewDialog.openInSystemError"));
    }
  };

  if (!audioSrc) return null;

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
      : <div className="w-full max-h-[90vh] max-w-[90vw]">
          <audio
            src={audioSrc}
            controls
            autoPlay
            aria-label={t("previewDialog.audioPlayer")}
            className="w-full"
            onError={() => setLoadError(t("previewDialog.audioLoadError"))}
          />
        </div>
      }
    </PreviewDialogShell>
  );
}
