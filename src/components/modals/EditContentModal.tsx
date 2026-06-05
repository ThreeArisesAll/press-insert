import React, { useState, useRef, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore, useAppStore, useNotificationStore } from "../../store";
import { Type, Image as ImageIcon, Video as VideoIcon, Audio as AudioIcon, GlobeIcon, Refresh } from "../icons";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { TextareaWithExpandButton } from "./shared/TextareaWithExpandButton";
import { MediaContentField } from "./shared/ContentMediaFields";
import type { Content } from "../../types";
import { getContentRapidId } from "../../utils/contentRapidId";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { revokeBlobUrl, replaceContentMediaFile } from "../../utils/contentImage";
import { resolveImageSrc } from "../../utils/imageSrc";
import { setContentTags, savePageThumbnail, updateContentThumbnail } from "../../api/tauri";
import { formatTagsInput, parseTagsInput } from "../../utils/tags";
import { useI18n } from "../../i18n";
import { Tooltip } from "../Tooltip";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";
import { validateMediaFile } from "../../utils/contentImage";
import { playSound } from "../../utils/sound";

type EditFormState = {
  textContent: string;
  noteText: string;
  tagsInput: string;
  imagePath: string;
  imagePreviewUrl: string;
  videoPath: string;
  videoPreviewUrl: string;
  audioPath: string;
  audioPreviewUrl: string;
  rapidIdInput: string;
  urlValue: string;
  thumbnailPath: string;
};

type UpdateContentInput = {
  id: number;
  text_value: string | null;
  image_path: string | null;
  video_path: string | null;
  audio_path: string | null;
  note_text: string | null;
  url_value: string | null;
  thumbnail_path: string | null;
};

const EMPTY_FORM_STATE: EditFormState = {
  textContent: "",
  noteText: "",
  tagsInput: "",
  imagePath: "",
  imagePreviewUrl: "",
  videoPath: "",
  videoPreviewUrl: "",
  audioPath: "",
  audioPreviewUrl: "",
  rapidIdInput: "",
  urlValue: "",
  thumbnailPath: "",
};

function buildFormState(content: Content): EditFormState {
  const baseState: EditFormState = {
    ...EMPTY_FORM_STATE,
    tagsInput: formatTagsInput(content.tags),
    rapidIdInput: String(getContentRapidId(content)),
  };

  switch (content.content_type) {
    case "text": {
      return { ...baseState, textContent: content.text_value || "", noteText: content.note_text || "" };
    }
    case "image": {
      const imagePath = content.image_path || "";
      return { ...baseState, noteText: content.note_text || "", imagePath, imagePreviewUrl: imagePath };
    }
    case "video": {
      const videoPath = content.video_path || "";
      return { ...baseState, noteText: content.note_text || "", videoPath, videoPreviewUrl: videoPath };
    }
    case "audio": {
      const audioPath = content.audio_path || "";
      return { ...baseState, noteText: content.note_text || "", audioPath, audioPreviewUrl: audioPath };
    }
    case "url": {
      return {
        ...baseState,
        noteText: content.note_text || "",
        urlValue: content.url_value || "",
        thumbnailPath: content.thumbnail_path || "",
      };
    }
  }
}

function buildUpdateInput(
  content: Content,
  contentId: number,
  textContent: string,
  noteText: string,
  persistedPaths: { imagePath: string; videoPath: string; audioPath: string },
  urlFields?: { urlValue: string; thumbnailPath: string },
): UpdateContentInput {
  const trimmedNoteText = noteText.trim() || null;

  switch (content.content_type) {
    case "text":
      return {
        id: contentId,
        text_value: textContent,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case "image":
      return {
        id: contentId,
        text_value: null,
        image_path: persistedPaths.imagePath,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case "video":
      return {
        id: contentId,
        text_value: null,
        image_path: null,
        video_path: persistedPaths.videoPath,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case "audio":
      return {
        id: contentId,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: persistedPaths.audioPath,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case "url":
      return {
        id: contentId,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: urlFields?.urlValue || null,
        thumbnail_path: urlFields?.thumbnailPath || null,
      };
  }
}

function getContentTypeMeta(contentType: Content["content_type"]): { icon: typeof Type; label: string } {
  switch (contentType) {
    case "text":
      return { icon: Type, label: "Text" };
    case "image":
      return { icon: ImageIcon, label: "Image" };
    case "video":
      return { icon: VideoIcon, label: "Video" };
    case "audio":
      return { icon: AudioIcon, label: "Audio" };
    case "url":
      return { icon: GlobeIcon, label: "URL" };
  }
}

function resolvePreviewSource(path: string): string {
  if (!path) {
    return "";
  }

  return resolveImageSrc(path);
}

function clearFileInput(ref: React.RefObject<HTMLInputElement>): void {
  if (ref.current) {
    ref.current.value = "";
  }
}

export function EditContentModal(): React.JSX.Element | null {
  const { t } = useI18n();
  const { isEditContentModalOpen, closeEditContentModal, editingContentId } = useModalStore();
  const contents = useContentStore((s) => s.contents);
  const updateContent = useContentStore((s) => s.updateContent);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const isDesktopApp = isTauriEnvironment();

  const editContentTypeLabels: Record<string, string> = {
    text: t("createContent.tabText"),
    image: t("createContent.tabImage"),
    video: t("createContent.tabVideo"),
    audio: t("createContent.tabAudio"),
    url: t("createContent.tabUrl"),
  };

  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [showTagTruncationWarning, setShowTagTruncationWarning] = useState(false);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = useState(false);
  const [showNoteTruncationWarning, setShowNoteTruncationWarning] = useState(false);
  const [imagePath, setImagePath] = useState<string>("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>("");
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [videoPath, setVideoPath] = useState<string>("");
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [audioPath, setAudioPath] = useState<string>("");
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>("");
  const [isImagePreviewDialogOpen, setIsImagePreviewDialogOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState<string>("");
  const [isVideoPreviewDialogOpen, setIsVideoPreviewDialogOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState<string>("");
  const [isAudioPreviewDialogOpen, setIsAudioPreviewDialogOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState<string>("");
  const [rapidIdInput, setRapidIdInput] = useState<string>("");
  const [urlValue, setUrlValue] = useState<string>("");
  const [thumbnailPath, setThumbnailPath] = useState<string>("");
  const [isFetchingThumbnail, setIsFetchingThumbnail] = useState(false);
  const MAX_RAPID_ID = 9007199254740991;
  const isPro = useAppStore((state) => state.isPro);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const rapidIdInputRef = useRef<HTMLInputElement>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);
  const [fileTypeError, setFileTypeError] = useState<string>("");

  const editingContent = contents.find((c) => c.id === editingContentId);
  const contentType = editingContent?.content_type;

  const handleRapidIdBlur = useCallback(() => {
    const parsed = parseInt(rapidIdInput.trim(), 10);
    const currentRapidId = getContentRapidId(editingContent);
    if (!rapidIdInput.trim() || isNaN(parsed) || parsed <= 0 || parsed > MAX_RAPID_ID) {
      useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
      setRapidIdInput(String(currentRapidId));
    }
  }, [rapidIdInput, editingContent, t]);
  const applyFormState = useCallback((state: EditFormState): void => {
    setTextContent(state.textContent);
    setNoteText(state.noteText);
    setTagsInput(state.tagsInput);
    setImagePath(state.imagePath);
    setImagePreviewUrl(state.imagePreviewUrl);
    setVideoPath(state.videoPath);
    setVideoPreviewUrl(state.videoPreviewUrl);
    setAudioPath(state.audioPath);
    setAudioPreviewUrl(state.audioPreviewUrl);
    setRapidIdInput(state.rapidIdInput);
    setUrlValue(state.urlValue);
    setThumbnailPath(state.thumbnailPath);
  }, []);

  const resetSelectedFiles = useCallback((): void => {
    setSelectedImageFile(null);
    setSelectedVideoFile(null);
    setSelectedAudioFile(null);
  }, []);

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
    clearFileInput(thumbnailInputRef);
  }, []);

  useEffect(() => {
    if (!editingContent) {
      return;
    }

    applyFormState(buildFormState(editingContent));
    resetSelectedFiles();
    closeAllPreviewDialogs();
  }, [editingContent, applyFormState, resetSelectedFiles, closeAllPreviewDialogs]);

  const resetForm = useCallback(() => {
    revokeBlobUrl(imagePreviewUrl);
    revokeBlobUrl(videoPreviewUrl);
    revokeBlobUrl(audioPreviewUrl);
    applyFormState(EMPTY_FORM_STATE);
    resetSelectedFiles();
    closeAllPreviewDialogs();
    clearAllFileInputs();
    setFileTypeError("");
  }, [
    imagePreviewUrl,
    videoPreviewUrl,
    audioPreviewUrl,
    applyFormState,
    resetSelectedFiles,
    closeAllPreviewDialogs,
    clearAllFileInputs,
  ]);

  const handleClose = useCallback(() => {
    resetForm();
    closeEditContentModal();
  }, [resetForm, closeEditContentModal]);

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
      setVideoPath(file.name || "video");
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
      setAudioPath(file.name || "audio");
      setAudioPreviewUrl(URL.createObjectURL(file));
      setFileTypeError("");
      closeAudioPreview();
    },
    [audioPreviewUrl, closeAudioPreview],
  );

  const handleThumbnailSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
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

      try {
        const savedPath = await savePageThumbnail(file);
        if (editingContentId) {
          await updateContentThumbnail(editingContentId, savedPath);
        }
        setThumbnailPath(savedPath);
        setFileTypeError("");
        e.target.value = "";
        useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("Failed to upload thumbnail:", message);
        e.target.value = "";
        useNotificationStore
          .getState()
          .enqueue({ message: `${t("editContent.thumbnailFetchError")}: ${message}`, type: "error" });
      }
    },
    [editingContentId, t],
  );

  useEffect(() => {
    return () => {
      revokeBlobUrl(imagePreviewUrl);
      revokeBlobUrl(videoPreviewUrl);
      revokeBlobUrl(audioPreviewUrl);
    };
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl]);

  const handleSave = useCallback(async () => {
    if (editingContentId === null || !editingContent) {
      return;
    }

    const { tags: parsedTags, hasInvalidTag } = parseTagsInput(tagsInput);

    if (editingContent.content_type === "text" && textContent.length > MAX_TEXT_LENGTH) {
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

    try {
      let persistedImagePath = imagePath;
      if (editingContent.content_type === "image" && selectedImageFile) {
        if (isDesktopApp) {
          persistedImagePath = await replaceContentMediaFile(editingContentId, selectedImageFile, "image");
        } else {
          persistedImagePath = imagePreviewUrl;
        }
      }
      let persistedVideoPath = videoPath;
      if (editingContent.content_type === "video" && selectedVideoFile) {
        if (isDesktopApp) {
          persistedVideoPath = await replaceContentMediaFile(editingContentId, selectedVideoFile, "video");
        } else {
          persistedVideoPath = selectedVideoFile.name || "video";
        }
      }
      let persistedAudioPath = audioPath;
      if (editingContent.content_type === "audio" && selectedAudioFile) {
        if (isDesktopApp) {
          persistedAudioPath = await replaceContentMediaFile(editingContentId, selectedAudioFile, "audio");
        } else {
          persistedAudioPath = selectedAudioFile.name || "audio";
        }
      }

      const updateInput = buildUpdateInput(
        editingContent,
        editingContentId,
        textContent,
        noteText,
        { imagePath: persistedImagePath, videoPath: persistedVideoPath, audioPath: persistedAudioPath },
        { urlValue, thumbnailPath },
      );

      const updated =
        isDesktopApp ?
          await invoke<Content>("update_content", { input: updateInput })
        : { ...editingContent, ...updateInput, updated_at: Date.now() };

      let updatedWithTags = isDesktopApp ? updated : { ...updated, tags: parsedTags };
      if (isDesktopApp) {
        try {
          const result = await setContentTags(editingContentId, parsedTags);
          updatedWithTags = result.content;
          if (result.truncated_tags.length > 0) {
            useNotificationStore
              .getState()
              .enqueue({
                message: `Some tags were truncated due to exceeding ${MAX_TAG_LENGTH} characters: ${result.truncated_tags.join(", ")}`,
                type: "info",
              });
          }
        } catch (error) {
          console.error("Failed to save content tags after update:", error);
          updatedWithTags = { ...updated, tags: editingContent.tags ?? [] };
        }
      }

      let updatedWithRapidId = updatedWithTags;
      if (isPro) {
        const parsedRapidId = parseInt(rapidIdInput.trim(), 10);
        const currentRapidId = getContentRapidId(editingContent);
        if (
          !isNaN(parsedRapidId) &&
          parsedRapidId > 0 &&
          parsedRapidId <= MAX_RAPID_ID &&
          parsedRapidId !== currentRapidId
        ) {
          if (isDesktopApp) {
            try {
              const rapidIdResult = await invoke<Content>("update_content_rapid_id", {
                input: { id: editingContentId, rapid_id: parsedRapidId },
              });
              updatedWithRapidId = {
                ...updatedWithRapidId,
                rapid_id: rapidIdResult.rapid_id,
                updated_at: rapidIdResult.updated_at,
              };
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              useNotificationStore
                .getState()
                .enqueue({
                  message:
                    message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsedRapidId }) : message,
                  type: "error",
                });
              setRapidIdInput(String(currentRapidId));
              return;
            }
          } else {
            updatedWithRapidId = { ...updatedWithRapidId, rapid_id: parsedRapidId, updated_at: Date.now() };
          }
        } else if (
          rapidIdInput.trim() &&
          (isNaN(parsedRapidId) || parsedRapidId <= 0 || parsedRapidId > MAX_RAPID_ID)
        ) {
          useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
          setRapidIdInput(String(currentRapidId));
          return;
        }
      }

      const updates = {
        text_value: updatedWithRapidId.text_value,
        image_path: updatedWithRapidId.image_path,
        video_path: updatedWithRapidId.video_path,
        audio_path: updatedWithRapidId.audio_path,
        note_text: updatedWithRapidId.note_text,
        url_value: updatedWithRapidId.url_value,
        thumbnail_path: updatedWithRapidId.thumbnail_path,
        tags: updatedWithRapidId.tags,
        rapid_id: updatedWithRapidId.rapid_id,
        updated_at: updatedWithRapidId.updated_at,
      };

      updateContent(editingContentId, updates);
      updateAppContent(editingContentId, updates);
      playSound("/sounds/success-3.mp3");
      handleClose();
    } catch (error) {
      console.error("Failed to update content:", error);
    }
  }, [
    editingContentId,
    editingContent,
    textContent,
    imagePath,
    imagePreviewUrl,
    selectedImageFile,
    videoPath,
    selectedVideoFile,
    audioPath,
    selectedAudioFile,
    noteText,
    tagsInput,
    urlValue,
    thumbnailPath,
    updateContent,
    updateAppContent,
    handleClose,
    isDesktopApp,
    rapidIdInput,
    isPro,
  ]);

  const displayImagePreviewSrc = resolvePreviewSource(imagePreviewUrl);
  const displayVideoPreviewSrc = resolvePreviewSource(videoPreviewUrl);
  const displayAudioPreviewSrc = resolvePreviewSource(audioPreviewUrl);

  useEffect(() => {
    if (contentType === "image" && previewImageSrc && previewImageSrc !== displayImagePreviewSrc) {
      closeImagePreview();
    }
  }, [contentType, previewImageSrc, displayImagePreviewSrc, closeImagePreview]);

  useEffect(() => {
    if (contentType === "video" && previewVideoSrc && previewVideoSrc !== displayVideoPreviewSrc) {
      closeVideoPreview();
    }
  }, [contentType, previewVideoSrc, displayVideoPreviewSrc, closeVideoPreview]);

  useEffect(() => {
    if (contentType === "audio" && previewAudioSrc && previewAudioSrc !== displayAudioPreviewSrc) {
      closeAudioPreview();
    }
  }, [contentType, previewAudioSrc, displayAudioPreviewSrc, closeAudioPreview]);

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

  if (!editingContent) {
    return null;
  }

  const { icon: ContentTypeIcon, label: contentTypeLabel } = getContentTypeMeta(contentType!);

  const isUrlValid = urlValue.trim() && /^https?:\/\/.+/i.test(urlValue.trim());

  const handleFetchThumbnail = useCallback(async () => {
    if (!editingContentId || !isUrlValid) {
      return;
    }

    // Use functional update to avoid depending on isFetchingThumbnail in deps array
    setIsFetchingThumbnail((prev) => {
      if (prev) return prev; // Already fetching, prevent duplicate requests
      return true;
    });

    try {
      const result = await invoke<{ png_bytes: number[]; url: string }>("capture_page_screenshot", {
        input: { url: urlValue },
      });
      const uint8Array = new Uint8Array(result.png_bytes);
      const blob = new Blob([uint8Array], { type: "image/png" });
      const file = new File([blob], "page_screenshot.png", { type: "image/png" });
      const savedPath = await savePageThumbnail(file);
      await updateContentThumbnail(editingContentId, savedPath);
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Failed to fetch page thumbnail:", message);
      useNotificationStore
        .getState()
        .enqueue({ message: `${t("editContent.thumbnailFetchError")}: ${message}`, type: "error" });
    } finally {
      setIsFetchingThumbnail(false);
    }
  }, [editingContentId, isUrlValid, urlValue, t]);

  let isSaveDisabled = false;
  switch (contentType) {
    case "text":
      isSaveDisabled = !textContent.trim();
      break;
    case "image":
      isSaveDisabled = !imagePreviewUrl;
      break;
    case "video":
      isSaveDisabled = !videoPath;
      break;
    case "audio":
      isSaveDisabled = !audioPath;
      break;
    case "url":
      isSaveDisabled = !urlValue.trim();
      break;
  }

  return (
    <>
      <ModalTemplate
        isOpen={isEditContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSave}
        isConfirmShortcutDisabled={isSaveDisabled}
        onEscapeKeyDown={(event) => {
          if (event.target === rapidIdInputRef.current) {
            event.preventDefault();
          }
        }}
        title={t("editContent.title")}
        maxWidth="lg"
        footer={
          <ModalActions>
            <ModalButton variant="surface" onClick={handleClose}>
              {t("editContent.cancel")}
            </ModalButton>
            <ModalButton variant="secondary" onClick={handleSave} disabled={isSaveDisabled}>
              <span>{t("editContent.save")}</span>
            </ModalButton>
          </ModalActions>
        }
      >
        <div className="flex items-center gap-1.5 p-4 bg-surface rounded-xl">
          <ContentTypeIcon className="w-5 h-5 text-primary" />
          <span className="text-sm font-semibold">{editContentTypeLabels[contentType]}</span>
          <span className="ml-auto text-sm text-foreground-variant flex items-center gap-1.5">
            {t("editContent.rapidId")}:
            {isPro ?
              <input
                ref={rapidIdInputRef}
                type="text"
                aria-label={t("editContent.rapidId")}
                value={rapidIdInput}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, "");
                  if (!raw) {
                    setRapidIdInput("");
                    return;
                  }
                  if (raw.length > 16) return;
                  const normalized = String(parseInt(raw, 10));
                  if (Number(normalized) > MAX_RAPID_ID) return;
                  setRapidIdInput(normalized);
                }}
                onBlur={handleRapidIdBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    (e.target as HTMLInputElement).blur();
                    (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setRapidIdInput(String(getContentRapidId(editingContent)));
                    (e.target as HTMLInputElement).blur();
                    (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                  }
                }}
                onFocus={(e) => requestAnimationFrame(() => e.target.select())}
                className="px-2 py-1 rounded-md bg-background text-sm text-foreground text-center perfect-flat font-semibold [field-sizing:content]"
                size={Math.max(2, rapidIdInput.length || 1)}
              />
            : <span
                className="cursor-pointer"
                onClick={() =>
                  useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdProFeature"), type: "info" })
                }
              >
                {getContentRapidId(editingContent)}
              </span>
            }
          </span>
        </div>

        {contentType === "text" && (
          <div className="space-y-2.5">
            <TextareaWithExpandButton
              value={textContent}
              onChange={setTextContent}
              placeholder={t("editContent.textPlaceholder")}
              source="edit"
              autoFocus
            />
            {showTextTruncationWarning && (
              <p className="text-xs text-red-500">
                {t("editContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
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
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    (e.target as HTMLInputElement).blur();
                    (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                  }
                }}
                placeholder={t("contentMedia.textNotePlaceholder")}
                maxLength={MAX_TEXT_LENGTH}
                className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
              />
              {showNoteTruncationWarning && (
                <p className="text-xs text-red-500">
                  {t("editContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
                </p>
              )}
            </div>
          </div>
        )}

        {contentType !== "text" && (
          <>
            {contentType === "image" && (
              <MediaContentField
                key={`image-${editingContent.id}`}
                inputId="image-upload-edit"
                inputRef={fileInputRef}
                accept="image/*"
                onFileChange={handleFileSelect}
                hasPreview={Boolean(imagePreviewUrl)}
                renderPreviewTrigger={() => (
                  <button
                    type="button"
                    onClick={() => openImagePreview(displayImagePreviewSrc)}
                    aria-label={t("editContent.imagePreview")}
                    className="perfect-flat"
                  >
                    <img
                      src={displayImagePreviewSrc}
                      alt={t("editContent.imagePreview")}
                      className="max-h-24 max-w-96 object-contain rounded-[6px]"
                      onError={() => setImagePreviewUrl("")}
                    />
                  </button>
                )}
                onOpenFilePicker={() => fileInputRef.current?.click()}
                uploadLabel={t("editContent.uploadImage")}
                noteValue={noteText}
                onNoteChange={setNoteText}
                notePlaceholder={t("contentMedia.textNotePlaceholder")}
                autoFocusNoteInput
                error={fileTypeError}
              />
            )}

            {contentType === "video" && (
              <MediaContentField
                key={`video-${editingContent.id}`}
                inputId="video-upload-edit"
                inputRef={videoInputRef}
                accept="video/*"
                onFileChange={handleVideoSelect}
                hasPreview={Boolean(displayVideoPreviewSrc)}
                renderPreviewTrigger={() => (
                  <button
                    type="button"
                    onClick={() => openVideoPreview(displayVideoPreviewSrc)}
                    aria-label={t("editContent.imagePreview")}
                    className="group relative rounded-[6px] perfect-flat"
                  >
                    <video
                      src={displayVideoPreviewSrc}
                      muted
                      playsInline
                      preload="metadata"
                      className="max-h-24 max-w-96 object-contain rounded-[6px]"
                      onError={() => setVideoPreviewUrl("")}
                    />
                    <span
                      data-testid="edit-video-thumbnail-play-icon"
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
                uploadLabel={t("editContent.uploadVideo")}
                changeButtonAriaLabel={t("editContent.changeFile")}
                noteValue={noteText}
                onNoteChange={setNoteText}
                notePlaceholder={t("contentMedia.textNotePlaceholder")}
                autoFocusNoteInput
                error={fileTypeError}
              />
            )}

            {contentType === "audio" && (
              <MediaContentField
                key={`audio-${editingContent.id}`}
                inputId="audio-upload-edit"
                inputRef={audioInputRef}
                accept="audio/*"
                onFileChange={handleAudioSelect}
                hasPreview={Boolean(audioPath)}
                renderPreviewTrigger={() => (
                  <button
                    type="button"
                    onClick={() => openAudioPreview(displayAudioPreviewSrc)}
                    aria-label={t("editContent.imagePreview")}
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
                uploadLabel={t("editContent.uploadAudio")}
                noteValue={noteText}
                onNoteChange={setNoteText}
                notePlaceholder={t("contentMedia.textNotePlaceholder")}
                autoFocusNoteInput
                error={fileTypeError}
              />
            )}

            {contentType === "url" && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("editContent.urlLabel")}</p>
                  <div className="relative">
                    <input
                      type="url"
                      value={urlValue}
                      onChange={(e) => setUrlValue(e.target.value)}
                      placeholder={t("editContent.urlPlaceholder")}
                      className="w-full p-4 pr-12 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                    />
                    <Tooltip content={t("editContent.fetchThumbnail")}>
                      <button
                        type="button"
                        onClick={handleFetchThumbnail}
                        disabled={!isUrlValid || isFetchingThumbnail}
                        className={
                          isFetchingThumbnail ?
                            "absolute top-1/2 -translate-y-1/2 right-3 rounded-sm bg-foreground/80 p-1.5 text-background opacity-50 cursor-not-allowed perfect-flat"
                          : "absolute top-1/2 -translate-y-1/2 right-3 rounded-sm bg-foreground/80 p-1.5 text-background transition-colors duration-200 hover:bg-primary hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed perfect-flat"
                        }
                        aria-label={t("editContent.fetchThumbnail")}
                      >
                        <span
                          style={
                            isFetchingThumbnail ?
                              { display: "block", animation: "pi-thumbnail-spin 1s linear infinite" }
                            : undefined
                          }
                        >
                          <Refresh className="h-4 w-4" />
                        </span>
                      </button>
                    </Tooltip>
                  </div>
                </div>
                {thumbnailPath && (
                  <div className="flex flex-col items-center">
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={() => openImagePreview(resolveImageSrc(thumbnailPath))}
                        aria-label={t("editContent.thumbnailPreview")}
                        className="rounded-[6px] perfect-flat"
                      >
                        <img
                          src={resolveImageSrc(thumbnailPath)}
                          alt={t("editContent.thumbnailPreview")}
                          className="max-h-24 max-w-96 object-contain rounded-[6px]"
                          onError={() => setThumbnailPath("")}
                        />
                      </button>
                    </div>
                    <input
                      ref={thumbnailInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleThumbnailSelect}
                      className="hidden"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => thumbnailInputRef.current?.click()}
                      className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
                    >
                      {t("contentMedia.changeFile")}
                    </button>
                  </div>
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
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        (e.target as HTMLInputElement).blur();
                        (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                      }
                    }}
                    placeholder={t("contentMedia.textNotePlaceholder")}
                    maxLength={MAX_TEXT_LENGTH}
                    className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                  />
                  {showNoteTruncationWarning && (
                    <p className="text-xs text-red-500">
                      {t("editContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
                    </p>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm text-foreground">{t("editContent.tags")}</p>
            {tagsInput.trim() ?
              <button
                type="button"
                onClick={() => setTagsInput("")}
                className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
              >
                {t("editContent.remove")}
              </button>
            : null}
          </div>
          <input
            type="text"
            value={tagsInput}
            onChange={(event) => setTagsInput(event.target.value)}
            placeholder={t("editContent.tagsPlaceholder")}
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          {showTagTruncationWarning && (
            <p className="text-xs text-red-500">
              {t("editContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })}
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
