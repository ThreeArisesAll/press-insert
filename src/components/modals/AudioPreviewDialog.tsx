import React from "react";
import { useI18n } from "../../i18n";
import { PreviewDialogShell } from "./common/PreviewDialogShell";

interface AudioPreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  audioSrc: string;
}

export const AudioPreviewDialog: React.FC<AudioPreviewDialogProps> = ({ isOpen, onOpenChange, audioSrc }) => {
  const { t } = useI18n();

  if (!audioSrc) {
    return null;
  }

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      <div className="w-full max-w-[90vw]">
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
};

export default AudioPreviewDialog;
