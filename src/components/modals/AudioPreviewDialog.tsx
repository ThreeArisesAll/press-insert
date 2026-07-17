import { useI18n } from "../../i18n";
import { PreviewDialogShell } from "./common/PreviewDialogShell";

export default function AudioPreviewDialog({
  isOpen,
  onOpenChange,
  audioSrc,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  audioSrc: string;
}) {
  const { t } = useI18n();

  if (!audioSrc) return null;

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      <div className="w-full max-h-[90vh] max-w-[90vw]">
        <audio
          src={audioSrc}
          controls
          autoPlay
          aria-label={t("previewDialog.audioPlayer")}
          className="w-full"
          onError={() => onOpenChange(false)}
        />
      </div>
    </PreviewDialogShell>
  );
}
