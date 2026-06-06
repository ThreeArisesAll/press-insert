import React, { useState, useRef, useCallback, useEffect } from "react";
import { safeInvoke } from "../../utils/safeInvoke";
import { useModalStore, useAppStore, useContentDataStore, useContentUiStore, useLibraryStore } from "../../store";
import { setSelectedContentIdInStores } from "../../store/selectedContentSync";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { TextareaWithExpandButton } from "./shared/TextareaWithExpandButton";
import { MediaContentField } from "./shared/ContentMediaFields";
import { NoteInput } from "./shared/NoteInput";
import { TagsInput } from "./shared/TagsInput";
import { captureAndSavePageThumbnail } from "./shared/captureAndSavePageThumbnail";
import { useContentFormMediaState } from "./shared/useContentFormMediaState";
import type { Content } from "../../types";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { getContents, setContentTags, updateContentThumbnail } from "../../api/tauri";
import { saveContentAudioFile, saveContentImageFile, saveContentVideoFile } from "../../utils/contentImage";
import { playSound } from "../../utils/sound";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { parseTagsInput } from "../../utils/tags";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";
import { useNotificationStore } from "../../store";

type ContentType = Content["content_type"];

type CreateContentInput = {
  library_id: number;
  content_type: ContentType;
  text_value: string | null;
  image_path: string | null;
  video_path: string | null;
  audio_path: string | null;
  note_text: string | null;
  url_value?: string | null;
  thumbnail_path?: string | null;
};

type PersistedPaths = { imagePath: string | null; videoPath: string | null; audioPath: string | null };

type TabConfig = { type: ContentType };

const CONTENT_TYPE_TABS: TabConfig[] = [
  { type: "text" },
  { type: "image" },
  { type: "video" },
  { type: "audio" },
  { type: "url" },
];

function buildCreateInput(
  libraryId: number,
  contentType: ContentType,
  textContent: string,
  noteText: string,
  persistedPaths: PersistedPaths,
  urlValue: string | null = null,
): CreateContentInput {
  const trimmedNoteText = noteText.trim() || null;

  switch (contentType) {
    case "text":
      return {
        library_id: libraryId,
        content_type: contentType,
        text_value: textContent,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
      };
    case "image":
      return {
        library_id: libraryId,
        content_type: contentType,
        text_value: null,
        image_path: persistedPaths.imagePath,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
      };
    case "video":
      return {
        library_id: libraryId,
        content_type: contentType,
        text_value: null,
        image_path: null,
        video_path: persistedPaths.videoPath,
        audio_path: null,
        note_text: trimmedNoteText,
      };
    case "audio":
      return {
        library_id: libraryId,
        content_type: contentType,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: persistedPaths.audioPath,
        note_text: trimmedNoteText,
      };
    case "url":
      return {
        library_id: libraryId,
        content_type: contentType,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: urlValue,
        thumbnail_path: null,
      };
  }
}

function buildLocalContent(
  localId: number,
  timestamp: number,
  rapidId: number,
  position: number,
  tags: string[],
  input: CreateContentInput,
): Content {
  return {
    id: localId,
    rapid_id: rapidId,
    library_id: input.library_id,
    content_type: input.content_type,
    text_value: input.text_value,
    image_path: input.image_path,
    video_path: input.video_path,
    audio_path: input.audio_path,
    note_text: input.note_text,
    url_value: input.url_value ?? null,
    thumbnail_path: input.thumbnail_path ?? null,
    tags,
    is_starred: false,
    position,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

export async function fetchUrlThumbnail(contentId: number, url: string): Promise<void> {
  try {
    const savedPath = await captureAndSavePageThumbnail(url);
    await updateContentThumbnail(contentId, savedPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Failed to auto-fetch URL thumbnail:", message);
    useNotificationStore.getState().enqueue({ message: `Failed to fetch page thumbnail: ${message}`, type: "error" });
  }
}

export function CreateContentModal(): React.JSX.Element {
  const { t } = useI18n();
  const { isCreateContentModalOpen, closeCreateContentModal } = useModalStore();
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const setLastAddedContentId = useContentUiStore((s) => s.setLastAddedContentId);
  const isDesktopApp = isTauriEnvironment();

  const contentTypeLabels: Record<string, string> = {
    text: t("createContent.tabText"),
    image: t("createContent.tabImage"),
    video: t("createContent.tabVideo"),
    audio: t("createContent.tabAudio"),
    url: t("createContent.tabUrl"),
  };

  const [contentType, setContentType] = useState<"text" | "image" | "video" | "audio" | "url">("text");
  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [showTagTruncationWarning, setShowTagTruncationWarning] = useState(false);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = useState(false);
  const [showNoteTruncationWarning, setShowNoteTruncationWarning] = useState(false);
  const [urlValue, setUrlValue] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const {
    imagePreviewUrl,
    selectedImageFile,
    videoPreviewUrl,
    selectedVideoFile,
    selectedAudioFile,
    audioPreviewUrl,
    fileTypeError,
    isImagePreviewOpen: isImagePreviewDialogOpen,
    previewImageSrc,
    isVideoPreviewOpen: isVideoPreviewDialogOpen,
    previewVideoSrc,
    isAudioPreviewOpen: isAudioPreviewDialogOpen,
    previewAudioSrc,
    selectFile,
    clearAllFileInputs,
    closeImagePreview,
    closeVideoPreview,
    closeAudioPreview,
    openImagePreview,
    openVideoPreview,
    openAudioPreview,
    setImagePreviewOpen,
    setVideoPreviewOpen,
    setAudioPreviewOpen,
    setImagePreviewUrl,
    setVideoPreviewUrl,
    setSelectedVideoFile,
    resetMedia,
  } = useContentFormMediaState();

  const resetForm = useCallback(() => {
    resetMedia();
    setContentType("text");
    setTextContent("");
    setNoteText("");
    setTagsInput("");
    clearAllFileInputs(fileInputRef, videoInputRef, audioInputRef);
    setUrlValue("");
  }, [resetMedia, clearAllFileInputs]);

  const handleClose = useCallback(() => {
    resetForm();
    closeCreateContentModal();
  }, [resetForm, closeCreateContentModal]);

  const handleFileSelect = useCallback(
    (kind: "image" | "video" | "audio") => (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }
      const error = selectFile(kind, file);
      if (error) {
        e.target.value = "";
      }
    },
    [selectFile],
  );
  const handleImageFileSelect = handleFileSelect("image");
  const handleVideoFileSelect = handleFileSelect("video");
  const handleAudioFileSelect = handleFileSelect("audio");

  useEffect(() => {
    if (previewImageSrc && previewImageSrc !== imagePreviewUrl) {
      closeImagePreview();
    }
  }, [previewImageSrc, imagePreviewUrl, closeImagePreview]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== videoPreviewUrl) {
      closeVideoPreview();
    }
  }, [previewVideoSrc, videoPreviewUrl, closeVideoPreview]);

  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== audioPreviewUrl) {
      closeAudioPreview();
    }
  }, [previewAudioSrc, audioPreviewUrl, closeAudioPreview]);

  const getHeadInsertionPosition = useCallback((existingContents: Content[], libraryId: number): number => {
    const libraryContents = existingContents.filter((content) => content.library_id === libraryId);
    const nonStarredContents = libraryContents.filter((content) => !content.is_starred);
    if (nonStarredContents.length > 0) {
      return Math.min(...nonStarredContents.map((content) => content.position));
    }
    const maxPosition = libraryContents.reduce((max, content) => Math.max(max, content.position), -1);
    return maxPosition + 1;
  }, []);

  const insertContentToStores = useCallback((newContent: Content) => {
    const contentDataState = useContentDataStore.getState();
    const appStoreState = useAppStore.getState();

    contentDataState.setContents(insertContentWithPositionShift(contentDataState.contents, newContent));
    appStoreState.setContents(insertContentWithPositionShift(appStoreState.contents, newContent));
  }, []);

  const handleSubmit = useCallback(async () => {
    if (selectedLibraryId === null) {
      return;
    }

    const { tags: parsedTags, hasInvalidTag } = parseTagsInput(tagsInput);

    if (contentType === "text" && textContent.length > MAX_TEXT_LENGTH) {
      setShowTextTruncationWarning(true);
      return;
    }

    if (noteText.length > MAX_TEXT_LENGTH) {
      setShowNoteTruncationWarning(true);
      return;
    }

    if (hasInvalidTag || parsedTags.length > MAX_TAGS_PER_CONTENT) {
      setShowTagTruncationWarning(true);
      return;
    }

    let persistedImagePath: string | null = null;
    if (contentType === "image") {
      if (!imagePreviewUrl) {
        return;
      }

      try {
        if (isDesktopApp) {
          if (!selectedImageFile) {
            return;
          }

          persistedImagePath = await saveContentImageFile(selectedImageFile);
        } else {
          persistedImagePath = imagePreviewUrl;
        }
      } catch (error) {
        console.error("Failed to persist image file:", error);
        return;
      }
    }
    let persistedVideoPath: string | null = null;
    if (contentType === "video") {
      if (!selectedVideoFile) {
        return;
      }

      try {
        if (isDesktopApp) {
          persistedVideoPath = await saveContentVideoFile(selectedVideoFile);
        } else {
          persistedVideoPath = selectedVideoFile.name || "video";
        }
      } catch (error) {
        console.error("Failed to persist video file:", error);
        return;
      }
    }
    let persistedAudioPath: string | null = null;
    if (contentType === "audio") {
      if (!selectedAudioFile) {
        return;
      }

      try {
        if (isDesktopApp) {
          persistedAudioPath = await saveContentAudioFile(selectedAudioFile);
        } else {
          persistedAudioPath = selectedAudioFile.name || "audio";
        }
      } catch (error) {
        console.error("Failed to persist audio file:", error);
        return;
      }
    }

    const createInput = buildCreateInput(
      selectedLibraryId,
      contentType,
      textContent,
      noteText,
      { imagePath: persistedImagePath, videoPath: persistedVideoPath, audioPath: persistedAudioPath },
      contentType === "url" ? urlValue.trim() : null,
    );

    if (isDesktopApp) {
      const createResult = await safeInvoke<Content>("create_content", { input: createInput });
      if (createResult.ok === false) {
        console.error("Failed to create content via backend:", createResult.error);
        return;
      }
      const newContent = createResult.data;

      let contentWithTags = newContent;
      if (parsedTags.length > 0) {
        try {
          const result = await setContentTags(newContent.id, parsedTags);
          contentWithTags = result.content;
          if (result.truncated_tags.length > 0) {
            useNotificationStore
              .getState()
              .enqueue({
                message: `Some tags were truncated due to exceeding ${MAX_TAG_LENGTH} characters: ${result.truncated_tags.join(", ")}`,
                type: "info",
              });
          }
        } catch (error) {
          console.error("Failed to save content tags after creation:", error);
        }
      }

      // Auto-fetch thumbnail for URL content
      if (contentType === "url" && isDesktopApp) {
        fetchUrlThumbnail(newContent.id, urlValue.trim());
      }

      try {
        const refreshedContents = await getContents(selectedLibraryId);
        const contentDataState = useContentDataStore.getState();
        const appStoreState = useAppStore.getState();
        contentDataState.setContents(mergeRefreshedLibrariesContents(contentDataState.contents, refreshedContents));
        appStoreState.setContents(mergeRefreshedLibrariesContents(appStoreState.contents, refreshedContents));
      } catch (refreshError) {
        console.error("Failed to refresh library after content creation:", refreshError);
        insertContentToStores(contentWithTags);
      }
      setLastAddedContentId(contentWithTags.id);
      setSelectedContentIdInStores(contentWithTags.id);
      playSound("/sounds/success-3.mp3");
      handleClose();
      return;
    }

    const localId = Date.now();
    const timestamp = Math.floor(localId / 1000);
    const existingContents = useContentDataStore.getState().contents;
    const nextRapidId =
      existingContents.reduce((maxId, content) => Math.max(maxId, content.rapid_id ?? content.id), 0) + 1;
    const insertionPosition = getHeadInsertionPosition(existingContents, selectedLibraryId);
    const newContent = buildLocalContent(localId, timestamp, nextRapidId, insertionPosition, parsedTags, createInput);

    if (
      (contentType === "text" && !textContent.trim()) ||
      (contentType === "image" && !persistedImagePath) ||
      (contentType === "video" && !persistedVideoPath) ||
      (contentType === "audio" && !persistedAudioPath) ||
      (contentType === "url" && !urlValue.trim())
    ) {
      return;
    }

    insertContentToStores(newContent);
    setLastAddedContentId(newContent.id);
    setSelectedContentIdInStores(newContent.id);
    playSound("/sounds/success-3.mp3");
    handleClose();
  }, [
    contentType,
    textContent,
    noteText,
    tagsInput,
    imagePreviewUrl,
    selectedImageFile,
    selectedVideoFile,
    selectedAudioFile,
    selectedLibraryId,
    getHeadInsertionPosition,
    insertContentToStores,
    setLastAddedContentId,
    handleClose,
    isDesktopApp,
    urlValue,
  ]);

  let isSubmitDisabled = false;
  switch (contentType) {
    case "text":
      isSubmitDisabled = !textContent.trim();
      break;
    case "image":
      isSubmitDisabled = !imagePreviewUrl;
      break;
    case "video":
      isSubmitDisabled = !selectedVideoFile;
      break;
    case "audio":
      isSubmitDisabled = !selectedAudioFile;
      break;
    case "url": {
      const trimmedUrl = urlValue.trim();
      try {
        const parsed = new URL(trimmedUrl);
        isSubmitDisabled = parsed.protocol !== "http:" && parsed.protocol !== "https:";
      } catch {
        isSubmitDisabled = true;
      }
      break;
    }
  }

  let contentFields: React.JSX.Element;
  if (contentType === "text") {
    contentFields = (
      <div className="space-y-2.5">
        <TextareaWithExpandButton
          value={textContent}
          onChange={setTextContent}
          placeholder={t("createContent.textPlaceholder")}
          source="create"
          autoFocus
        />
        {showTextTruncationWarning && (
          <p className="text-xs text-red-500">
            {t("createContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
          </p>
        )}
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          blurOnEnter={false}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
          }
        />
      </div>
    );
  } else if (contentType === "url") {
    contentFields = (
      <div className="space-y-4">
        <input
          type="url"
          value={urlValue}
          onChange={(e) => setUrlValue(e.target.value)}
          placeholder={t("createContent.urlPlaceholder")}
          autoFocus
          className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
        />
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          blurOnEnter={false}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
          }
        />
      </div>
    );
  } else {
    let mediaSection: React.JSX.Element;

    if (contentType === "image") {
      mediaSection = (
        <MediaContentField
          key="image"
          inputId="image-upload"
          inputRef={fileInputRef}
          accept="image/*"
          onFileChange={handleImageFileSelect}
          hasPreview={Boolean(imagePreviewUrl)}
          renderPreviewTrigger={() => (
            <button
              type="button"
              onClick={() => openImagePreview(imagePreviewUrl)}
              aria-label={t("createContent.clickToPreviewImage")}
              className="rounded-[6px] perfect-flat"
            >
              <img
                src={imagePreviewUrl}
                alt={t("createContent.imagePreview")}
                className="max-h-24 max-w-96 object-contain rounded-[6px]"
                onError={() => setImagePreviewUrl("")}
              />
            </button>
          )}
          onOpenFilePicker={() => fileInputRef.current?.click()}
          uploadLabel={t("createContent.uploadImage")}
          noteValue={noteText}
          onNoteChange={setNoteText}
          notePlaceholder={t("contentMedia.textNotePlaceholder")}
          autoFocusNoteInput
          error={fileTypeError}
        />
      );
    } else if (contentType === "video") {
      mediaSection = (
        <MediaContentField
          key="video"
          inputId="video-upload"
          inputRef={videoInputRef}
          accept="video/*"
          onFileChange={handleVideoFileSelect}
          hasPreview={Boolean(selectedVideoFile && videoPreviewUrl)}
          renderPreviewTrigger={() => (
            <button
              type="button"
              onClick={() => openVideoPreview(videoPreviewUrl)}
              aria-label={t("createContent.videoPreview")}
              className="group relative rounded-[6px] perfect-flat"
            >
              <video
                src={videoPreviewUrl}
                muted
                playsInline
                preload="metadata"
                className="max-h-24 max-w-96 object-contain rounded-[6px]"
                onError={() => {
                  setVideoPreviewUrl("");
                  setSelectedVideoFile(null);
                }}
              />
              <span
                data-testid="create-video-thumbnail-play-icon"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-6 w-6 translate-x-px"
                  >
                    <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                  </svg>
                </span>
              </span>
            </button>
          )}
          onOpenFilePicker={() => videoInputRef.current?.click()}
          uploadLabel={t("createContent.uploadVideo")}
          changeButtonAriaLabel={t("contentMedia.changeFile")}
          noteValue={noteText}
          onNoteChange={setNoteText}
          notePlaceholder={t("contentMedia.textNotePlaceholder")}
          autoFocusNoteInput
          error={fileTypeError}
        />
      );
    } else {
      mediaSection = (
        <MediaContentField
          key="audio"
          inputId="audio-upload"
          inputRef={audioInputRef}
          accept="audio/*"
          onFileChange={handleAudioFileSelect}
          hasPreview={Boolean(selectedAudioFile)}
          renderPreviewTrigger={() => (
            <button
              type="button"
              onClick={() => openAudioPreview(audioPreviewUrl)}
              aria-label={t("createContent.clickToPreviewImage")}
              className="group relative h-24 w-24 rounded-[6px] overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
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
                data-testid="create-audio-thumbnail-play-icon"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-6 w-6 translate-x-px"
                  >
                    <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                  </svg>
                </span>
              </span>
            </button>
          )}
          onOpenFilePicker={() => audioInputRef.current?.click()}
          uploadLabel={t("createContent.uploadAudio")}
          noteValue={noteText}
          onNoteChange={setNoteText}
          notePlaceholder={t("contentMedia.textNotePlaceholder")}
          autoFocusNoteInput
          error={fileTypeError}
        />
      );
    }

    contentFields = mediaSection;
  }

  return (
    <>
      <ModalTemplate
        isOpen={isCreateContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSubmit}
        isConfirmShortcutDisabled={isSubmitDisabled}
        title={t("createContent.title")}
        maxWidth="lg"
        footer={
          <ModalActions>
            <ModalButton variant="surface" onClick={handleClose}>
              {t("createContent.cancel")}
            </ModalButton>
            <ModalButton variant="secondary" onClick={handleSubmit} disabled={isSubmitDisabled}>
              <span>{t("createContent.create")}</span>
            </ModalButton>
          </ModalActions>
        }
      >
        <div className="grid grid-cols-5 overflow-hidden rounded-xl">
          {CONTENT_TYPE_TABS.map(({ type }) => (
            <button
              key={type}
              type="button"
              onClick={() => setContentType(type)}
              className={[
                "flex items-center justify-center p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm font-bold",
                contentType === type ? "bg-primary" : "bg-surface hover:bg-surface-variant",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span>{contentTypeLabels[type]}</span>
            </button>
          ))}
        </div>

        <div className="w-full">{contentFields}</div>

        <TagsInput
          value={tagsInput}
          onChange={setTagsInput}
          label={t("createContent.tags")}
          placeholder={t("createContent.tagsPlaceholder")}
          removeLabel={t("common.remove")}
          warning={
            showTagTruncationWarning ?
              t("createContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })
            : null
          }
        />
      </ModalTemplate>
      <ImagePreviewDialog
        isOpen={isImagePreviewDialogOpen}
        onOpenChange={setImagePreviewOpen}
        imageSrc={previewImageSrc}
      />
      <VideoPreviewDialog
        isOpen={isVideoPreviewDialogOpen}
        onOpenChange={setVideoPreviewOpen}
        videoSrc={previewVideoSrc}
      />
      <AudioPreviewDialog
        isOpen={isAudioPreviewDialogOpen}
        onOpenChange={setAudioPreviewOpen}
        audioSrc={previewAudioSrc}
      />
    </>
  );
}
