import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../Icon";
import { useI18n } from "../../i18n";
import { getPreviewCategory, getFileExtension, formatFileSize } from "../../utils/filePreview";
import { playSound } from "../../utils/sound";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { invoke } from "@tauri-apps/api/core";

interface FilePreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  filePath: string;
  /** Real filesystem path for "open in system" and file info queries.
   *  When omitted, falls back to filePath. */
  systemFilePath?: string;
}

/**
 * Full-screen preview dialog for file content.
 * Routes to the appropriate preview dialog based on file type.
 * Falls back to a simple info display for generic files.
 */
export const FilePreviewDialog: React.FC<FilePreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  filePath,
  systemFilePath,
}) => {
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

  const fileName = filePath.split("/").pop() || filePath;
  const extension = getFileExtension(filePath);

  React.useEffect(() => {
    if (!isOpen || !filePath) return;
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

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      playSound("/sounds/cancel-1.mp3");
    }
    onOpenChange(open);
  };

  const handleOpenInSystem = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-shell");
      await open(filePath);
    } catch (error) {
      console.error("Failed to open file:", error);
    }
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="
            fixed inset-0 z-[70] bg-black/80
            data-[state=open]:animate-in data-[state=closed]:animate-out
            data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
          "
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        />
        <Dialog.Content
          className="
            fixed inset-0 z-[70] flex items-center justify-center p-4 perfect-flat
          "
          onOpenAutoFocus={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              handleOpenChange(false);
            }
            event.stopPropagation();
          }}
        >
          <Dialog.Title className="sr-only">{t("previewDialog.fileInfoTitle")}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("previewDialog.fileInfoTitle")}</Dialog.Description>

          <Dialog.Close asChild>
            <button
              type="button"
              className="
                absolute right-4 top-4 perfect-flat rounded-sm p-2
                bg-surface text-foreground hover:bg-primary
                transition-colors duration-200
              "
              aria-label={t("previewDialog.closePreview")}
            >
              <X className="w-6 h-6" />
            </button>
          </Dialog.Close>

          <div
            className="bg-background rounded-2xl p-4 max-w-md w-full mx-4 perfect-flat"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold mb-4">{t("previewDialog.fileInfoTitle")}</h3>
            <div className="space-y-2">
              <p className="text-sm text-foreground">
                <span className="text-foreground-variant">File: </span>
                {fileName}
              </p>
              <div className="flex items-center gap-2 text-xs text-foreground-variant">
                {extension && <span className="uppercase">{extension}</span>}
                {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
              </div>
              <p className="text-sm text-foreground-variant break-all">{filePath}</p>
            </div>
            <div className="mt-4">
              <ModalActions>
                <ModalButton
                  variant="surface"
                  className={MODAL_FOOTER_BUTTON_CLASS}
                  onClick={() => handleOpenChange(false)}
                >
                  {t("previewDialog.closePreview")}
                </ModalButton>
                <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleOpenInSystem}>
                  {t("previewDialog.openInSystem")}
                </ModalButton>
              </ModalActions>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default FilePreviewDialog;
