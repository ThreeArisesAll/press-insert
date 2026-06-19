import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../Icon";
import { useI18n } from "../../i18n";

interface VideoPreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  videoSrc: string;
  title?: string;
  closeAriaLabel?: string;
}

export const VideoPreviewDialog: React.FC<VideoPreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  videoSrc,
  title: titleProp,
  closeAriaLabel: closeAriaLabelProp,
}) => {
  const { t } = useI18n();
  const title = titleProp ?? t("previewDialog.fileTitle");
  const closeAriaLabel = closeAriaLabelProp ?? t("previewDialog.closePreview");
  const [showCoverPlayIcon, setShowCoverPlayIcon] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setShowCoverPlayIcon(true);
    }
  }, [isOpen, videoSrc]);

  if (!videoSrc) {
    return null;
  }

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="
            fixed inset-0 z-[70] bg-black/80
            data-[state=open]:animate-in data-[state=closed]:animate-out
            data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
          "
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(false);
          }}
        />
        <Dialog.Content
          className="
            fixed inset-0 z-[70] flex items-center justify-center p-6 perfect-flat
          "
          onOpenAutoFocus={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onOpenChange(false);
            }
            event.stopPropagation();
          }}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("previewDialog.fileDesc")}</Dialog.Description>

          <Dialog.Close asChild>
            <button
              type="button"
              className="
                absolute right-6 top-6 perfect-flat rounded-sm p-2
                bg-surface text-foreground hover:bg-primary
                transition-colors duration-200
              "
              aria-label={closeAriaLabel}
            >
              <X className="w-6 h-6" />
            </button>
          </Dialog.Close>

          <div className="relative max-h-[90vh] max-w-[90vw]">
            <video
              src={videoSrc}
              controls
              autoPlay
              playsInline
              aria-label={t("previewDialog.videoPlayer")}
              className="max-h-[90vh] max-w-[90vw] rounded-2xl perfect-flat"
              onPlay={() => setShowCoverPlayIcon(false)}
              onPlaying={() => setShowCoverPlayIcon(false)}
              onPause={() => setShowCoverPlayIcon(true)}
              onEnded={() => setShowCoverPlayIcon(true)}
              onWaiting={() => setShowCoverPlayIcon(true)}
              onError={() => onOpenChange(false)}
            />
            {showCoverPlayIcon && (
              <span
                data-testid="video-preview-play-icon-overlay"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 hover:scale-105">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-10 w-10">
                    <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                  </svg>
                </span>
              </span>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default VideoPreviewDialog;
