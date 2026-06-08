import React from "react";
import { useI18n } from "../../i18n";
import { getPreviewCategory } from "../../utils/filePreview";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";

interface FilePreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  filePath: string;
}

/**
 * Full-screen preview dialog for file content.
 * Routes to the appropriate preview dialog based on file type.
 * Falls back to a simple info display for generic files.
 */
export const FilePreviewDialog: React.FC<FilePreviewDialogProps> = ({ isOpen, onOpenChange, filePath }) => {
  const { t } = useI18n();

  if (!filePath) return null;

  const category = getPreviewCategory(filePath);

  switch (category) {
    case "image":
      return <ImagePreviewDialog isOpen={isOpen} onOpenChange={onOpenChange} imageSrc={filePath} />;
    case "video":
      return <VideoPreviewDialog isOpen={isOpen} onOpenChange={onOpenChange} videoSrc={filePath} />;
    case "audio":
      return <AudioPreviewDialog isOpen={isOpen} onOpenChange={onOpenChange} audioSrc={filePath} />;
    default:
      // Generic file — show info + open button
      return <GenericFileInfoDialog isOpen={isOpen} onOpenChange={onOpenChange} filePath={filePath} />;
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

  const handleOpenInSystem = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-shell");
      await open(filePath);
    } catch (error) {
      console.error("Failed to open file:", error);
    }
  };

  if (!isOpen) return null;

  const fileName = filePath.split("/").pop() || filePath;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="bg-background rounded-2xl p-6 max-w-md w-full mx-4 perfect-flat"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-lg font-semibold mb-4">{t("previewDialog.fileTitle")}</h3>
        <div className="space-y-3">
          <p className="text-sm text-foreground">
            <span className="text-foreground-variant">File: </span>
            {fileName}
          </p>
          <p className="text-sm text-foreground-variant break-all">{filePath}</p>
        </div>
        <div className="mt-6 flex gap-3 justify-end">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="px-4 py-2 rounded-lg bg-surface text-sm text-foreground hover:bg-surface-variant transition-colors"
          >
            {t("previewDialog.closePreview")}
          </button>
          <button
            type="button"
            onClick={handleOpenInSystem}
            className="px-4 py-2 rounded-lg bg-primary text-sm text-background hover:opacity-90 transition-opacity"
          >
            {t("previewDialog.openInSystem")}
          </button>
        </div>
      </div>
    </div>
  );
}

export default FilePreviewDialog;
