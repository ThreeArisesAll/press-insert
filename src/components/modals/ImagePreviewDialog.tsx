import React from "react";
import { useI18n } from "../../i18n";
import { PreviewDialogShell } from "./common/PreviewDialogShell";

interface ImagePreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  imageSrc: string;
}

export const ImagePreviewDialog: React.FC<ImagePreviewDialogProps> = ({ isOpen, onOpenChange, imageSrc }) => {
  const { t } = useI18n();

  if (!imageSrc) {
    return null;
  }

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      <img
        src={imageSrc}
        alt={t("previewDialog.imageLabel")}
        className="max-h-[90vh] max-w-[90vw] object-contain rounded-2xl overflow-hidden perfect-flat"
        onError={() => onOpenChange(false)}
      />
    </PreviewDialogShell>
  );
};

export default ImagePreviewDialog;
