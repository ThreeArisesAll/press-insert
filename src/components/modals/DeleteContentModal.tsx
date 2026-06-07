import React, { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentDataStore } from "../../store";
import { useI18n } from "../../i18n";
import { getContentRapidId } from "../../utils/contentRapidId";
import { resolveImageSrc } from "../../utils/imageSrc";
import { playSound } from "../../utils/sound";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import { clearContentSelectionInStores } from "../../store/selectedContentSync";

/**
 * DeleteContentModal Component
 * Modal for confirming content deletion
 */
export const DeleteContentModal: React.FC = () => {
  const { isDeleteContentModalOpen, closeDeleteContentModal, deletingContentId, deletingContentIds } = useModalStore();
  const contents = useContentDataStore((s) => s.contents);
  const setContents = useContentDataStore((s) => s.setContents);
  const { t } = useI18n();

  const resolvedDeletingContentIds =
    deletingContentIds.length > 0 ? deletingContentIds
    : deletingContentId !== null ? [deletingContentId]
    : [];
  const deletingContents = resolvedDeletingContentIds
    .map((contentId) => contents.find((content) => content.id === contentId) ?? null)
    .filter((content): content is NonNullable<typeof content> => content !== null);
  const primaryDeletingContent = deletingContents[0] ?? null;
  const isBulkDelete = deletingContents.length > 1;
  const [isImagePreviewOpen, setIsImagePreviewOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState("");
  const [isVideoPreviewOpen, setIsVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");
  const [isAudioPreviewOpen, setIsAudioPreviewOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");
  const [mediaLoadFailed, setMediaLoadFailed] = useState(false);

  // Reset media load state when modal opens
  useEffect(() => {
    if (isDeleteContentModalOpen) {
      setMediaLoadFailed(false);
    }
  }, [isDeleteContentModalOpen]);

  // Get content to be deleted
  // Handle confirm deletion
  const handleConfirm = useCallback(async () => {
    if (resolvedDeletingContentIds.length === 0) {
      return;
    }

    try {
      for (const contentId of resolvedDeletingContentIds) {
        await invoke("delete_content", { id: contentId });
      }

      const deletedContentIdSet = new Set(resolvedDeletingContentIds);
      setContents(contents.filter((content) => !deletedContentIdSet.has(content.id)));
      clearContentSelectionInStores();
      playSound("/sounds/success-3.mp3");
      closeDeleteContentModal();
    } catch (error) {
      console.error("Failed to delete content:", error);
    }
  }, [resolvedDeletingContentIds, setContents, contents, closeDeleteContentModal]);

  // Handle close
  const handleClose = useCallback(() => {
    closeDeleteContentModal();
  }, [closeDeleteContentModal]);

  // Keyboard events: Esc to cancel
  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!isDeleteContentModalOpen) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);
        handleClose();
      }
    },
    [isDeleteContentModalOpen, handleClose],
  );

  useGlobalKeydown(handleGlobalKeyDown, { enabled: isDeleteContentModalOpen, priority: 110 });

  const imagePreviewSrc = useMemo(() => {
    if (
      !primaryDeletingContent ||
      primaryDeletingContent.content_type !== "image" ||
      !primaryDeletingContent.image_path
    )
      return null;
    return resolveImageSrc(primaryDeletingContent.image_path);
  }, [primaryDeletingContent]);
  const videoPreviewSrc = useMemo(() => {
    if (
      !primaryDeletingContent ||
      primaryDeletingContent.content_type !== "video" ||
      !primaryDeletingContent.video_path
    )
      return null;
    return resolveImageSrc(primaryDeletingContent.video_path);
  }, [primaryDeletingContent]);
  const audioPreviewSrc = useMemo(() => {
    if (
      !primaryDeletingContent ||
      primaryDeletingContent.content_type !== "audio" ||
      !primaryDeletingContent.audio_path
    )
      return null;
    return resolveImageSrc(primaryDeletingContent.audio_path);
  }, [primaryDeletingContent]);
  const thumbnailPreviewSrc = useMemo(() => {
    if (
      !primaryDeletingContent ||
      primaryDeletingContent.content_type !== "url" ||
      !primaryDeletingContent.thumbnail_path
    )
      return null;
    return resolveImageSrc(primaryDeletingContent.thumbnail_path);
  }, [primaryDeletingContent]);

  const handleOpenImagePreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!imagePreviewSrc) return;
      setPreviewImageSrc(imagePreviewSrc);
      setIsImagePreviewOpen(true);
    },
    [imagePreviewSrc],
  );
  const handleOpenVideoPreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!videoPreviewSrc) return;
      setPreviewVideoSrc(videoPreviewSrc);
      setIsVideoPreviewOpen(true);
    },
    [videoPreviewSrc],
  );
  const handleOpenAudioPreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!audioPreviewSrc) return;
      setPreviewAudioSrc(audioPreviewSrc);
      setIsAudioPreviewOpen(true);
    },
    [audioPreviewSrc],
  );

  if (!primaryDeletingContent) {
    return null;
  }
  const contentPreview =
    primaryDeletingContent.content_type === "text" ? primaryDeletingContent.text_value || ""
    : primaryDeletingContent.content_type === "url" ? primaryDeletingContent.url_value || ""
    : "";
  const previewRapidIds = deletingContents.map((content) => getContentRapidId(content)).join(", ");

  return (
    <ModalTemplate
      isOpen={isDeleteContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirm}
      title={
        <span className="text-destructive">
          {isBulkDelete ? t("deleteContent.titlePlural") : t("deleteContent.titleSingular")}
        </span>
      }
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose}>
            {t("deleteContent.cancel")}
          </ModalButton>
          <ModalButton variant="destructive" onClick={handleConfirm}>
            {t("deleteContent.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      {/* Description */}
      <p className="text-sm text-foreground-variant">
        {isBulkDelete ? t("deleteContent.warningPlural") : t("deleteContent.warningSingular")}
      </p>

      <ModalSection>
        {/* Content preview */}
        <div className="p-4 bg-surface rounded-xl">
          {isBulkDelete ?
            <>
              <p className="text-sm">{t("deleteContent.count", { count: deletingContents.length })}</p>
              <p className="mt-2 text-sm text-foreground-variant truncate" title={previewRapidIds}>
                {t("deleteContent.rapidIds")}: {previewRapidIds}
              </p>
            </>
          : <div className="flex items-center gap-3">
              {primaryDeletingContent.content_type !== "text" &&
                (imagePreviewSrc && !mediaLoadFailed ?
                  <button
                    type="button"
                    onClick={handleOpenImagePreview}
                    className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] perfect-flat"
                    aria-label={t("contentItem.clickToPreviewImage")}
                  >
                    <img
                      src={imagePreviewSrc}
                      alt=""
                      className="h-full w-full object-cover"
                      onError={() => setMediaLoadFailed(true)}
                    />
                  </button>
                : videoPreviewSrc && !mediaLoadFailed ?
                  <button
                    type="button"
                    onClick={handleOpenVideoPreview}
                    className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-black perfect-flat"
                    aria-label={t("contentItem.clickToPreviewVideo")}
                  >
                    <video
                      src={videoPreviewSrc}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                      onError={() => setMediaLoadFailed(true)}
                    />
                    <span
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      aria-hidden="true"
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
                        <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3 translate-x-px">
                          <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                        </svg>
                      </span>
                    </span>
                  </button>
                : audioPreviewSrc && !mediaLoadFailed ?
                  <button
                    type="button"
                    onClick={handleOpenAudioPreview}
                    className="group relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px] bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
                    aria-label={t("contentItem.clickToPreviewAudio")}
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.25)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.85)_70%,_rgba(0,0,0,0.95)_100%)]"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-500/50 to-zinc-700/10"
                    />
                    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                      <span className="h-3 w-3 rounded-full bg-zinc-100/90 ring-2 ring-zinc-900/90" />
                    </span>
                    <span
                      data-testid="audio-thumbnail-play-icon"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          className="h-3 w-3 translate-x-px"
                        >
                          <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                        </svg>
                      </span>
                    </span>
                  </button>
                : thumbnailPreviewSrc && !mediaLoadFailed ?
                  <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px]">
                    <img
                      src={thumbnailPreviewSrc}
                      alt=""
                      className="h-full w-full object-cover"
                      onError={() => setMediaLoadFailed(true)}
                    />
                  </div>
                : <DefaultThumbnail
                    contentType={primaryDeletingContent.content_type as "image" | "video" | "audio" | "url"}
                    className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px]"
                    iconClassName="h-6 w-6"
                  />)}
              <div className="min-w-0 flex-1">
                {contentPreview ?
                  <p className="truncate text-sm" title={contentPreview}>
                    {contentPreview.slice(0, 100)}
                    {contentPreview.length > 100 ? "..." : ""}
                  </p>
                : null}
                <p
                  className={`text-sm text-foreground-variant ${primaryDeletingContent.content_type !== "text" && primaryDeletingContent.content_type !== "url" ? "text-right" : "mt-2"}`}
                >
                  {t("deleteContent.rapidId")}: {getContentRapidId(primaryDeletingContent)}
                </p>
              </div>
            </div>
          }
        </div>

        {/* Warning box */}
        <ModalAlert>
          {isBulkDelete ? t("deleteContent.warnPermanentPlural") : t("deleteContent.warnPermanentSingular")}
        </ModalAlert>
      </ModalSection>

      <ImagePreviewDialog
        isOpen={isImagePreviewOpen}
        onOpenChange={(open) => {
          setIsImagePreviewOpen(open);
          if (!open) setPreviewImageSrc("");
        }}
        imageSrc={previewImageSrc}
      />
      <VideoPreviewDialog
        isOpen={isVideoPreviewOpen}
        onOpenChange={(open) => {
          setIsVideoPreviewOpen(open);
          if (!open) setPreviewVideoSrc("");
        }}
        videoSrc={previewVideoSrc}
      />
      <AudioPreviewDialog
        isOpen={isAudioPreviewOpen}
        onOpenChange={(open) => {
          setIsAudioPreviewOpen(open);
          if (!open) setPreviewAudioSrc("");
        }}
        audioSrc={previewAudioSrc}
      />
    </ModalTemplate>
  );
};
