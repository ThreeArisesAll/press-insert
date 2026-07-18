import React from "react";
import { useI18n } from "../../i18n";
import { getPreviewCategory, getFileExtension, formatFileSize } from "../../utils/filePreview";
import { openInSystem } from "../../lib/ipc";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import { ModalActions, ModalButton } from "./common/ModalTemplate";
import { PreviewDialogShell } from "./common/PreviewDialogShell";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { invoke } from "@tauri-apps/api/core";

interface FilePreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  filePath: string;
  systemFilePath?: string;
}

export const FilePreviewDialog: React.FC<FilePreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  filePath,
  systemFilePath,
}) => {
  if (!filePath) return null;

  switch (getPreviewCategory(systemFilePath || filePath)) {
    case "image":
      return (
        <ImagePreviewDialog isOpen={isOpen} onOpenChange={onOpenChange} imageSrc={filePath} filePath={systemFilePath} />
      );
    case "video":
      return (
        <VideoPreviewDialog
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          videoSrc={filePath}
          systemFilePath={systemFilePath}
        />
      );
    case "audio":
      return (
        <AudioPreviewDialog
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          audioSrc={filePath}
          systemFilePath={systemFilePath}
        />
      );
    default:
      return (
        <GenericFileInfoDialog isOpen={isOpen} onOpenChange={onOpenChange} filePath={systemFilePath || filePath} />
      );
  }
};

function GenericFileInfoDialog({
  isOpen,
  onOpenChange,
  filePath,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  filePath: string;
}) {
  const { t } = useI18n();
  const [fileSize, setFileSize] = React.useState<number | null>(null);
  const [openError, setOpenError] = React.useState<string | null>(null);

  const fileName = filePath.split("/").pop() || filePath;
  const extension = getFileExtension(filePath);

  React.useEffect(() => {
    if (!isOpen || !filePath) return;
    setOpenError(null);
    let cancelled = false;
    invoke<{ size: number }>("get_file_info", { input: { file_path: filePath } })
      .then((info) => {
        if (!cancelled) setFileSize(info.size);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, filePath]);

  const handleOpenInSystem = async () => {
    setOpenError(null);
    try {
      await openInSystem(filePath);
    } catch {
      setOpenError(t("previewDialog.openInSystemError"));
    }
  };

  return (
    <PreviewDialogShell isOpen={isOpen} onOpenChange={onOpenChange}>
      <div className="bg-background rounded-2xl p-4 max-w-md w-full mx-4 perfect-flat space-y-4">
        <div className="p-4 bg-surface rounded-xl space-y-0.5">
          <p className="text-xs text-foreground">{fileName}</p>
          <div className="flex items-center gap-1.5 text-[10px] text-foreground-variant">
            {extension && <span className="uppercase">{extension}</span>}
            {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
          </div>
          <p className="text-[10px] text-foreground-variant break-all">{filePath}</p>
        </div>
        {openError && (
          <p className="text-xs text-destructive bg-destructive/20 rounded-xl p-4" role="alert">
            {openError}
          </p>
        )}
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={() => onOpenChange(false)}>
            {t("previewDialog.closePreview")}
          </ModalButton>
          <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleOpenInSystem}>
            {t("previewDialog.openInSystem")}
          </ModalButton>
        </ModalActions>
      </div>
    </PreviewDialogShell>
  );
}

export default FilePreviewDialog;
