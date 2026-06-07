import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useModalStore, useContentDataStore, useLibraryStore } from "../../store";
import { getContentRapidId } from "../../utils/contentRapidId";
import { resolveImageSrc } from "../../utils/imageSrc";
import { playSound } from "../../utils/sound";
import { MoreContentIndicator, TopContentIndicator } from "../ScrollEdgeIndicators";
import { DefaultThumbnail } from "../DefaultThumbnail";
import ModalTemplate, { ModalActions, ModalButton, ModalFieldGroup, ModalSection } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useI18n } from "../../i18n";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";

export interface MoveContentModalProps {
  onMoveContent: (contentIds: number[], toLibraryId: number) => Promise<void>;
}

export const MoveContentModal: React.FC<MoveContentModalProps> = ({ onMoveContent }) => {
  const { t } = useI18n();
  const { isMoveContentModalOpen, closeMoveContentModal, movingContentId, movingContentIds } = useModalStore();
  const contents = useContentDataStore((state) => state.contents);
  const libraries = useLibraryStore((state) => state.libraries);
  const [targetLibraryId, setTargetLibraryId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [targetLibrariesScrollContainer, setTargetLibrariesScrollContainer] = useState<HTMLDivElement | null>(null);
  const [isImagePreviewOpen, setIsImagePreviewOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState("");
  const [isVideoPreviewOpen, setIsVideoPreviewOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState("");
  const [isAudioPreviewOpen, setIsAudioPreviewOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");
  const [mediaLoadFailed, setMediaLoadFailed] = useState(false);

  const resolvedMovingContentIds = useMemo(() => {
    if (movingContentIds.length > 0) {
      return movingContentIds;
    }
    return movingContentId !== null ? [movingContentId] : [];
  }, [movingContentId, movingContentIds]);
  const movingContents = useMemo(() => {
    const contentById = new Map(contents.map((content) => [content.id, content] as const));
    return resolvedMovingContentIds
      .map((contentId) => contentById.get(contentId) ?? null)
      .filter((content): content is NonNullable<typeof content> => content !== null);
  }, [contents, resolvedMovingContentIds]);
  const primaryMovingContent = movingContents[0] ?? null;
  const availableTargetLibraries = useMemo(() => {
    if (movingContents.length === 0) {
      return [];
    }
    // Mixed-library search selections can target any library that would move
    // at least one selected item somewhere new.
    return libraries.filter((library) => movingContents.some((content) => content.library_id !== library.id));
  }, [libraries, movingContents]);
  const contentCountsByLibrary = useMemo(() => {
    const counts = new Map<number, number>();
    for (const content of contents) {
      counts.set(content.library_id, (counts.get(content.library_id) ?? 0) + 1);
    }
    return counts;
  }, [contents]);
  const targetLibrariesScrollContainerRef = useCallback((node: HTMLDivElement | null) => {
    setTargetLibrariesScrollContainer((previous) => (previous === node ? previous : node));
  }, []);
  const resolveActiveTargetLibrariesScrollContainer = useCallback(() => {
    return targetLibrariesScrollContainer?.isConnected ? targetLibrariesScrollContainer : null;
  }, [targetLibrariesScrollContainer]);

  useEffect(() => {
    if (!isMoveContentModalOpen) {
      setTargetLibraryId(null);
      setIsSubmitting(false);
      setErrorMessage(null);
      setMediaLoadFailed(false);
      return;
    }

    setTargetLibraryId((currentTargetLibraryId) => {
      if (
        currentTargetLibraryId !== null &&
        availableTargetLibraries.some((library) => library.id === currentTargetLibraryId)
      ) {
        return currentTargetLibraryId;
      }
      return availableTargetLibraries[0]?.id ?? null;
    });
    setIsSubmitting(false);
    setErrorMessage(null);
    setMediaLoadFailed(false);
  }, [availableTargetLibraries, isMoveContentModalOpen]);

  const handleClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    closeMoveContentModal();
  }, [closeMoveContentModal, isSubmitting]);

  const handleConfirmMove = useCallback(async () => {
    if (movingContents.length === 0 || targetLibraryId === null) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onMoveContent(
        movingContents.map((content) => content.id),
        targetLibraryId,
      );
      playSound("/sounds/success-3.mp3");
      closeMoveContentModal();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  }, [closeMoveContentModal, movingContents, onMoveContent, targetLibraryId]);

  const imagePreviewSrc = useMemo(() => {
    if (!primaryMovingContent || primaryMovingContent.content_type !== "image" || !primaryMovingContent.image_path)
      return null;
    return resolveImageSrc(primaryMovingContent.image_path);
  }, [primaryMovingContent]);
  const videoPreviewSrc = useMemo(() => {
    if (!primaryMovingContent || primaryMovingContent.content_type !== "video" || !primaryMovingContent.video_path)
      return null;
    return resolveImageSrc(primaryMovingContent.video_path);
  }, [primaryMovingContent]);
  const audioPreviewSrc = useMemo(() => {
    if (!primaryMovingContent || primaryMovingContent.content_type !== "audio" || !primaryMovingContent.audio_path)
      return null;
    return resolveImageSrc(primaryMovingContent.audio_path);
  }, [primaryMovingContent]);
  const thumbnailPreviewSrc = useMemo(() => {
    if (!primaryMovingContent || primaryMovingContent.content_type !== "url" || !primaryMovingContent.thumbnail_path)
      return null;
    return resolveImageSrc(primaryMovingContent.thumbnail_path);
  }, [primaryMovingContent]);
  const previewText =
    primaryMovingContent?.content_type === "text" ? (primaryMovingContent?.text_value ?? "")
    : primaryMovingContent?.content_type === "url" ? (primaryMovingContent?.url_value ?? "")
    : "";
  const previewRapidIds = movingContents.map((content) => getContentRapidId(content)).join(", ");
  const isBulkMove = movingContents.length > 1;
  const isMoveDisabled = isSubmitting || targetLibraryId === null || movingContents.length === 0;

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

  if (!primaryMovingContent) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isMoveContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirmMove}
      isConfirmShortcutDisabled={isMoveDisabled}
      title={isBulkMove ? t("moveContent.titlePlural") : t("moveContent.titleSingular")}
      maxWidth="lg"
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose} disabled={isSubmitting}>
            {t("moveContent.cancel")}
          </ModalButton>
          <ModalButton variant="secondary" onClick={handleConfirmMove} disabled={isMoveDisabled}>
            {t("moveContent.move")}
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="rounded-xl bg-surface p-4">
          {isBulkMove ?
            <>
              <p className="text-sm">{t("moveContent.count", { count: movingContents.length })}</p>
              <p className="mt-2 truncate text-sm text-foreground-variant" title={previewRapidIds}>
                {t("moveContent.rapidId")}: {previewRapidIds}
              </p>
            </>
          : <div className="flex items-center gap-3">
              {primaryMovingContent.content_type !== "text" &&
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
                    contentType={primaryMovingContent.content_type as "image" | "video" | "audio" | "url"}
                    className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-[6px]"
                    iconClassName="h-6 w-6"
                  />)}
              <div className="min-w-0 flex-1">
                {previewText ?
                  <p className="truncate text-sm" title={previewText}>
                    {previewText.slice(0, 100)}
                    {previewText.length > 100 ? "..." : ""}
                  </p>
                : null}
                <p
                  className={`text-sm text-foreground-variant ${primaryMovingContent.content_type !== "text" && primaryMovingContent.content_type !== "url" ? "text-right" : "mt-2"}`}
                >
                  {t("moveContent.rapidId")}: {getContentRapidId(primaryMovingContent)}
                </p>
              </div>
            </div>
          }
        </div>

        <ModalFieldGroup className="!space-y-2">
          <label id="move-content-target-library-label" className="text-sm text-foreground">
            {t("moveContent.targetLibrary")}
          </label>
          {availableTargetLibraries.length > 0 ?
            <div className="relative overflow-hidden rounded-xl">
              <TopContentIndicator
                scrollContainer={resolveActiveTargetLibrariesScrollContainer()}
                isEmpty={false}
                height={80}
                backgroundColor="hsl(var(--surface))"
              />
              <div
                ref={targetLibrariesScrollContainerRef}
                role="radiogroup"
                aria-labelledby="move-content-target-library-label"
                className="max-h-60 overflow-y-auto rounded-xl scrollbar-hide"
              >
                {availableTargetLibraries.map((library) => {
                  const itemCount = contentCountsByLibrary.get(library.id) ?? 0;
                  return (
                    <button
                      key={library.id}
                      type="button"
                      role="radio"
                      aria-checked={targetLibraryId === library.id}
                      aria-label={library.name}
                      onClick={() => setTargetLibraryId(library.id)}
                      disabled={isSubmitting}
                      className={`
                        flex w-full items-center justify-between gap-2 p-3 text-left text-sm transition-colors duration-200 perfect-flat
                        ${
                          targetLibraryId === library.id ?
                            "bg-secondary font-bold text-foreground"
                          : "bg-surface text-foreground/70 hover:bg-primary"
                        }
                        ${isSubmitting ? "cursor-not-allowed opacity-50" : "cursor-pointer"}
                      `}
                    >
                      <span className="truncate text-foreground">
                        {library.library_type === "clipboard" ? t("libraryList.clipboardName") : library.name}
                      </span>
                      <span
                        aria-hidden="true"
                        className={
                          targetLibraryId === library.id ? "font-bold text-foreground" : "text-sm text-foreground/70"
                        }
                      >
                        ({itemCount})
                      </span>
                    </button>
                  );
                })}
              </div>
              <MoreContentIndicator
                scrollContainer={resolveActiveTargetLibrariesScrollContainer()}
                isEmpty={false}
                height={80}
                backgroundColor="hsl(var(--surface))"
              />
            </div>
          : <ModalAlert>{t("moveContent.noLibrary")}</ModalAlert>}
        </ModalFieldGroup>

        {errorMessage && <ModalAlert>{errorMessage}</ModalAlert>}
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
