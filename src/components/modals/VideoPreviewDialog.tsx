import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../Icon";
import { useI18n } from "../../i18n";
import { openInSystem } from "../../lib/ipc";

interface VideoPreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  videoSrc: string;
  /** Absolute filesystem path for "open in system" fallback. */
  systemFilePath?: string;
  title?: string;
  closeAriaLabel?: string;
}

export const VideoPreviewDialog: React.FC<VideoPreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  videoSrc,
  systemFilePath,
  title: titleProp,
  closeAriaLabel: closeAriaLabelProp,
}) => {
  const { t } = useI18n();
  const title = titleProp ?? t("previewDialog.fileTitle");
  const closeAriaLabel = closeAriaLabelProp ?? t("previewDialog.closePreview");
  const [showCoverPlayIcon, setShowCoverPlayIcon] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setShowCoverPlayIcon(true);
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

  if (!videoSrc) {
    return null;
  }

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="
            fixed inset-0 z-[70] bg-black/80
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
            fixed inset-0 z-[70] flex items-center justify-center p-4 perfect-flat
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

          <Dialog.Close asChild>
            <button
              type="button"
              className="
                absolute right-4 top-4 perfect-flat rounded-xl p-2
                bg-surface text-foreground hover:bg-primary
                transition-colors duration-200
              "
              aria-label={closeAriaLabel}
            >
              <X className="w-6 h-6" />
            </button>
          </Dialog.Close>

          {loadError ?
            <div className="flex flex-col items-center gap-4 rounded-2xl bg-surface p-8 max-w-md">
              <p className="text-center text-foreground">{loadError}</p>
              {systemFilePath && (
                <button
                  type="button"
                  onClick={handleOpenInSystem}
                  className="rounded-lg bg-primary px-4 py-2 text-background hover:opacity-90"
                >
                  {t("previewDialog.openInSystem")}
                </button>
              )}
            </div>
          : <div className="relative max-h-[90vh] max-w-[90vw]">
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
                onError={() => setLoadError(t("previewDialog.videoLoadError"))}
              />
              {showCoverPlayIcon && (
                <span
                  data-testid="video-preview-play-icon-overlay"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 hover:scale-105">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      className="h-10 w-10"
                    >
                      <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                    </svg>
                  </span>
                </span>
              )}
            </div>
          }
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default VideoPreviewDialog;
