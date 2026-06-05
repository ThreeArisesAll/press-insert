import React, { useState, useRef, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore, useLibraryStore, useAppStore } from "../../store";
import { setSelectedContentIdInStores } from "../../store/selectedContentSync";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { TextareaWithExpandButton } from "./shared/TextareaWithExpandButton";
import { MediaContentField } from "./shared/ContentMediaFields";
import type { Content } from "../../types";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { getContents, setContentTags } from "../../api/tauri";
import {
  revokeBlobUrl,
  saveContentAudioFile,
  saveContentImageFile,
  saveContentVideoFile,
} from "../../utils/contentImage";
import { savePageThumbnail, updateContentThumbnail } from "../../api/tauri";
import { playSound } from "../../utils/sound";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { parseTagsInput } from "../../utils/tags";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";
import { useNotificationStore } from "../../store";
import { validateMediaFile } from "../../utils/contentImage";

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

function clearFileInput(ref: React.RefObject<HTMLInputElement>): void {
  if (ref.current) {
    ref.current.value = "";
  }
}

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
    const result = await invoke<{ png_bytes: number[]; url: string }>("capture_page_screenshot", { input: { url } });
    const uint8Array = new Uint8Array(result.png_bytes);
    const blob = new Blob([uint8Array], { type: "image/png" });
    const file = new File([blob], "page_screenshot.png", { type: "image/png" });
    const savedPath = await savePageThumbnail(file);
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
  const setLastAddedContentId = useContentStore((s) => s.setLastAddedContentId);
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
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>("");
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>("");
  const [isImagePreviewDialogOpen, setIsImagePreviewDialogOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState<string>("");
  const [isVideoPreviewDialogOpen, setIsVideoPreviewDialogOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState<string>("");
  const [isAudioPreviewDialogOpen, setIsAudioPreviewDialogOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const latestImagePreviewUrlRef = useRef<string>("");
  const latestVideoPreviewUrlRef = useRef<string>("");
  const latestAudioPreviewUrlRef = useRef<string>("");
  const [fileTypeError, setFileTypeError] = useState<string>("");
  const [urlValue, setUrlValue] = useState("");

  const closeImagePreview = useCallback((): void => {
    setIsImagePreviewDialogOpen(false);
    setPreviewImageSrc("");
  }, []);

  const closeVideoPreview = useCallback((): void => {
    setIsVideoPreviewDialogOpen(false);
    setPreviewVideoSrc("");
  }, []);

  const closeAudioPreview = useCallback((): void => {
    setIsAudioPreviewDialogOpen(false);
    setPreviewAudioSrc("");
  }, []);

  const closeAllPreviewDialogs = useCallback((): void => {
    closeImagePreview();
    closeVideoPreview();
    closeAudioPreview();
  }, [closeImagePreview, closeVideoPreview, closeAudioPreview]);

  const clearAllFileInputs = useCallback((): void => {
    clearFileInput(fileInputRef);
    clearFileInput(videoInputRef);
    clearFileInput(audioInputRef);
  }, []);

  const resetForm = useCallback(() => {
    revokeBlobUrl(imagePreviewUrl);
    revokeBlobUrl(videoPreviewUrl);
    revokeBlobUrl(audioPreviewUrl);
    setContentType("text");
    setTextContent("");
    setNoteText("");
    setTagsInput("");
    setImagePreviewUrl("");
    setSelectedImageFile(null);
    setVideoPreviewUrl("");
    setSelectedVideoFile(null);
    setSelectedAudioFile(null);
    setAudioPreviewUrl("");
    closeAllPreviewDialogs();
    clearAllFileInputs();
    setFileTypeError("");
    setUrlValue("");
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl, closeAllPreviewDialogs, clearAllFileInputs]);

  const handleClose = useCallback(() => {
    resetForm();
    closeCreateContentModal();
  }, [resetForm, closeCreateContentModal]);

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      const error = validateMediaFile(file, "image");
      if (error) {
        setFileTypeError(error);
        e.target.value = "";
        return;
      }

      revokeBlobUrl(imagePreviewUrl);
      setImagePreviewUrl(URL.createObjectURL(file));
      setFileTypeError("");
      setSelectedImageFile(file);
      closeImagePreview();
    },
    [imagePreviewUrl, closeImagePreview],
  );

  useEffect(() => {
    latestImagePreviewUrlRef.current = imagePreviewUrl;
  }, [imagePreviewUrl]);

  useEffect(() => {
    latestVideoPreviewUrlRef.current = videoPreviewUrl;
  }, [videoPreviewUrl]);

  useEffect(() => {
    latestAudioPreviewUrlRef.current = audioPreviewUrl;
  }, [audioPreviewUrl]);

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

  const openImagePreview = useCallback((src: string) => {
    if (!src) {
      return;
    }

    setPreviewImageSrc(src);
    setIsImagePreviewDialogOpen(true);
  }, []);

  const openVideoPreview = useCallback((src: string) => {
    if (!src) {
      return;
    }

    setPreviewVideoSrc(src);
    setIsVideoPreviewDialogOpen(true);
  }, []);

  const openAudioPreview = useCallback((src: string) => {
    if (!src) {
      return;
    }

    setPreviewAudioSrc(src);
    setIsAudioPreviewDialogOpen(true);
  }, []);

  const handleVideoSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      const error = validateMediaFile(file, "video");
      if (error) {
        setFileTypeError(error);
        e.target.value = "";
        return;
      }

      revokeBlobUrl(videoPreviewUrl);
      setSelectedVideoFile(file);
      setVideoPreviewUrl(URL.createObjectURL(file));
      setFileTypeError("");
      closeVideoPreview();
    },
    [videoPreviewUrl, closeVideoPreview],
  );

  const handleAudioSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      const error = validateMediaFile(file, "audio");
      if (error) {
        setFileTypeError(error);
        e.target.value = "";
        return;
      }

      revokeBlobUrl(audioPreviewUrl);
      setSelectedAudioFile(file);
      setAudioPreviewUrl(URL.createObjectURL(file));
      setFileTypeError("");
      closeAudioPreview();
    },
    [audioPreviewUrl, closeAudioPreview],
  );

  useEffect(() => {
    return () => {
      revokeBlobUrl(latestImagePreviewUrlRef.current);
      revokeBlobUrl(latestVideoPreviewUrlRef.current);
      revokeBlobUrl(latestAudioPreviewUrlRef.current);
    };
  }, []);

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
    const contentStoreState = useContentStore.getState();
    const appStoreState = useAppStore.getState();

    contentStoreState.setContents(insertContentWithPositionShift(contentStoreState.contents, newContent));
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
      try {
        const newContent = await invoke<Content>("create_content", { input: createInput });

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
          const contentStoreState = useContentStore.getState();
          const appStoreState = useAppStore.getState();
          contentStoreState.setContents(mergeRefreshedLibrariesContents(contentStoreState.contents, refreshedContents));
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
      } catch (error) {
        console.error("Failed to create content via backend:", error);
        return;
      }
    }

    const localId = Date.now();
    const timestamp = Math.floor(localId / 1000);
    const existingContents = useContentStore.getState().contents;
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
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm text-foreground">{t("contentMedia.textNote")}</p>
            {noteText.trim() ?
              <button
                type="button"
                onClick={() => setNoteText("")}
                className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
              >
                {t("contentMedia.remove")}
              </button>
            : null}
          </div>
          <input
            type="text"
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={t("contentMedia.textNotePlaceholder")}
            maxLength={MAX_TEXT_LENGTH}
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          {showNoteTruncationWarning && (
            <p className="text-xs text-red-500">
              {t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
            </p>
          )}
        </div>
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
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm text-foreground">{t("contentMedia.textNote")}</p>
            {noteText.trim() ?
              <button
                type="button"
                onClick={() => setNoteText("")}
                className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
              >
                {t("contentMedia.remove")}
              </button>
            : null}
          </div>
          <input
            type="text"
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={t("contentMedia.textNotePlaceholder")}
            maxLength={MAX_TEXT_LENGTH}
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          {showNoteTruncationWarning && (
            <p className="text-xs text-red-500">
              {t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
            </p>
          )}
        </div>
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
          onFileChange={handleFileSelect}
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
          onFileChange={handleVideoSelect}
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
          onFileChange={handleAudioSelect}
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

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm text-foreground">{t("createContent.tags")}</p>
            {tagsInput.trim() ?
              <button
                type="button"
                onClick={() => setTagsInput("")}
                className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
              >
                {t("common.remove")}
              </button>
            : null}
          </div>
          <input
            type="text"
            value={tagsInput}
            onChange={(event) => setTagsInput(event.target.value)}
            placeholder={t("createContent.tagsPlaceholder")}
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          {showTagTruncationWarning && (
            <p className="text-xs text-red-500">
              {t("createContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })}
            </p>
          )}
        </div>
      </ModalTemplate>
      <ImagePreviewDialog
        isOpen={isImagePreviewDialogOpen}
        onOpenChange={setIsImagePreviewDialogOpen}
        imageSrc={previewImageSrc}
      />
      <VideoPreviewDialog
        isOpen={isVideoPreviewDialogOpen}
        onOpenChange={(open) => {
          setIsVideoPreviewDialogOpen(open);
          if (!open) {
            setPreviewVideoSrc("");
          }
        }}
        videoSrc={previewVideoSrc}
      />
      <AudioPreviewDialog
        isOpen={isAudioPreviewDialogOpen}
        onOpenChange={(open) => {
          setIsAudioPreviewDialogOpen(open);
          if (!open) {
            setPreviewAudioSrc("");
          }
        }}
        audioSrc={previewAudioSrc}
      />
    </>
  );
}
