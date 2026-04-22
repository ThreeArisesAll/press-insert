import React, { useState, useRef, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore, useAppStore } from "../../store";
import { Type, Image as ImageIcon, Video as VideoIcon, Audio as AudioIcon, Upload } from "../icons";
import ModalTemplate, { ModalActions, ModalButton } from "./ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { TextareaWithExpandButton, InputWithExpandButton } from "./TextareaWithExpandButton";
import type { Content } from "../../types";
import { getContentDisplayId } from "../../utils/contentDisplayId";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import {
  revokeBlobUrl,
  saveContentAudioFile,
  saveContentImageFile,
  saveContentVideoFile,
} from "../../utils/contentImage";
import { resolveImageSrc } from "../../utils/imageSrc";
import { setContentTags } from "../../api/tauri";
import { formatTagsInput, parseTagsInput } from "../../utils/tags";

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
  noteImagePath: string;
  noteImagePreviewUrl: string;
};

type UpdateContentInput = {
  id: number;
  text_value: string | null;
  image_path: string | null;
  video_path: string | null;
  audio_path: string | null;
  note_text: string | null;
  note_image_path: string | null;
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
  noteImagePath: "",
  noteImagePreviewUrl: "",
};

function buildFormState(content: Content): EditFormState {
  const baseState: EditFormState = {
    ...EMPTY_FORM_STATE,
    tagsInput: formatTagsInput(content.tags),
  };

  switch (content.content_type) {
    case "text": {
      const noteImagePath = content.note_image_path || "";
      return {
        ...baseState,
        textContent: content.text_value || "",
        noteImagePath,
        noteImagePreviewUrl: noteImagePath,
      };
    }
    case "image": {
      const imagePath = content.image_path || "";
      return {
        ...baseState,
        noteText: content.note_text || "",
        imagePath,
        imagePreviewUrl: imagePath,
      };
    }
    case "video": {
      const videoPath = content.video_path || "";
      return {
        ...baseState,
        noteText: content.note_text || "",
        videoPath,
        videoPreviewUrl: videoPath,
      };
    }
    case "audio": {
      const audioPath = content.audio_path || "";
      return {
        ...baseState,
        noteText: content.note_text || "",
        audioPath,
        audioPreviewUrl: audioPath,
      };
    }
  }
}

function buildUpdateInput(
  content: Content,
  contentId: number,
  textContent: string,
  noteText: string,
  persistedPaths: {
    imagePath: string;
    videoPath: string;
    audioPath: string;
    noteImagePath: string;
  }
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
        note_text: null,
        note_image_path: persistedPaths.noteImagePath || null,
      };
    case "image":
      return {
        id: contentId,
        text_value: null,
        image_path: persistedPaths.imagePath,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        note_image_path: null,
      };
    case "video":
      return {
        id: contentId,
        text_value: null,
        image_path: null,
        video_path: persistedPaths.videoPath,
        audio_path: null,
        note_text: trimmedNoteText,
        note_image_path: null,
      };
    case "audio":
      return {
        id: contentId,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: persistedPaths.audioPath,
        note_text: trimmedNoteText,
        note_image_path: null,
      };
  }
}

function getContentTypeMeta(contentType: Content["content_type"]): {
  icon: typeof Type;
  label: string;
} {
  switch (contentType) {
    case "text":
      return { icon: Type, label: "Text" };
    case "image":
      return { icon: ImageIcon, label: "Image" };
    case "video":
      return { icon: VideoIcon, label: "Video" };
    case "audio":
      return { icon: AudioIcon, label: "Audio" };
  }
}

function getNotePlaceholder(contentType: Exclude<Content["content_type"], "text">): string {
  switch (contentType) {
    case "image":
      return "Enter image note...";
    case "video":
      return "Enter video note...";
    case "audio":
      return "Enter audio note...";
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
  const { isEditContentModalOpen, closeEditContentModal, editingContentId } = useModalStore();
  const contents = useContentStore((s) => s.contents);
  const updateContent = useContentStore((s) => s.updateContent);
  const updateAppContent = useAppStore((state) => state.updateContent);
  const isDesktopApp = isTauriEnvironment();

  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [imagePath, setImagePath] = useState<string>("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>("");
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [videoPath, setVideoPath] = useState<string>("");
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [audioPath, setAudioPath] = useState<string>("");
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>("");
  const [noteImagePath, setNoteImagePath] = useState<string>("");
  const [noteImagePreviewUrl, setNoteImagePreviewUrl] = useState<string>("");
  const [selectedNoteImageFile, setSelectedNoteImageFile] = useState<File | null>(null);
  const [isImagePreviewDialogOpen, setIsImagePreviewDialogOpen] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState<string>("");
  const [isVideoPreviewDialogOpen, setIsVideoPreviewDialogOpen] = useState(false);
  const [previewVideoSrc, setPreviewVideoSrc] = useState<string>("");
  const [isAudioPreviewDialogOpen, setIsAudioPreviewDialogOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const noteImageInputRef = useRef<HTMLInputElement>(null);

  const editingContent = contents.find((c) => c.id === editingContentId);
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
    setNoteImagePath(state.noteImagePath);
    setNoteImagePreviewUrl(state.noteImagePreviewUrl);
  }, []);

  const resetSelectedFiles = useCallback((): void => {
    setSelectedImageFile(null);
    setSelectedVideoFile(null);
    setSelectedAudioFile(null);
    setSelectedNoteImageFile(null);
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
    clearFileInput(noteImageInputRef);
    clearFileInput(videoInputRef);
    clearFileInput(audioInputRef);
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
    revokeBlobUrl(noteImagePreviewUrl);
    applyFormState(EMPTY_FORM_STATE);
    resetSelectedFiles();
    closeAllPreviewDialogs();
    clearAllFileInputs();
  }, [
    imagePreviewUrl,
    videoPreviewUrl,
    audioPreviewUrl,
    noteImagePreviewUrl,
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

      revokeBlobUrl(imagePreviewUrl);
      setImagePreviewUrl(URL.createObjectURL(file));
      setSelectedImageFile(file);
      closeImagePreview();
    },
    [imagePreviewUrl, closeImagePreview]
  );

  const handleNoteImageSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      revokeBlobUrl(noteImagePreviewUrl);
      setNoteImagePreviewUrl(URL.createObjectURL(file));
      setSelectedNoteImageFile(file);
      closeImagePreview();
    },
    [noteImagePreviewUrl, closeImagePreview]
  );

  const handleVideoSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      revokeBlobUrl(videoPreviewUrl);
      setSelectedVideoFile(file);
      setVideoPath(file.name || "video");
      setVideoPreviewUrl(URL.createObjectURL(file));
      closeVideoPreview();
    },
    [videoPreviewUrl, closeVideoPreview]
  );

  const handleAudioSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      revokeBlobUrl(audioPreviewUrl);
      setSelectedAudioFile(file);
      setAudioPath(file.name || "audio");
      setAudioPreviewUrl(URL.createObjectURL(file));
      closeAudioPreview();
    },
    [audioPreviewUrl, closeAudioPreview]
  );

  const handleRemoveNoteImage = useCallback(() => {
    revokeBlobUrl(noteImagePreviewUrl);
    setNoteImagePath("");
    setNoteImagePreviewUrl("");
    setSelectedNoteImageFile(null);
    closeImagePreview();
    clearFileInput(noteImageInputRef);
  }, [noteImagePreviewUrl, closeImagePreview]);

  useEffect(() => {
    return () => {
      revokeBlobUrl(imagePreviewUrl);
      revokeBlobUrl(videoPreviewUrl);
      revokeBlobUrl(audioPreviewUrl);
      revokeBlobUrl(noteImagePreviewUrl);
    };
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl, noteImagePreviewUrl]);

  const handleSave = useCallback(async () => {
    if (editingContentId === null || !editingContent) {
      return;
    }

    try {
      let persistedImagePath = imagePath;
      if (editingContent.content_type === "image" && selectedImageFile) {
        if (isDesktopApp) {
          persistedImagePath = await saveContentImageFile(selectedImageFile);
        } else {
          persistedImagePath = imagePreviewUrl;
        }
      }
      let persistedVideoPath = videoPath;
      if (editingContent.content_type === "video" && selectedVideoFile) {
        if (isDesktopApp) {
          persistedVideoPath = await saveContentVideoFile(selectedVideoFile);
        } else {
          persistedVideoPath = selectedVideoFile.name || "video";
        }
      }
      let persistedAudioPath = audioPath;
      if (editingContent.content_type === "audio" && selectedAudioFile) {
        if (isDesktopApp) {
          persistedAudioPath = await saveContentAudioFile(selectedAudioFile);
        } else {
          persistedAudioPath = selectedAudioFile.name || "audio";
        }
      }
      let persistedNoteImagePath = noteImagePath;
      if (editingContent.content_type === "text") {
        if (!noteImagePreviewUrl) {
          persistedNoteImagePath = "";
        } else if (selectedNoteImageFile) {
          if (isDesktopApp) {
            persistedNoteImagePath = await saveContentImageFile(selectedNoteImageFile);
          } else {
            persistedNoteImagePath = noteImagePreviewUrl;
          }
        } else {
          persistedNoteImagePath = noteImagePreviewUrl;
        }
      }

      const updateInput = buildUpdateInput(
        editingContent,
        editingContentId,
        textContent,
        noteText,
        {
          imagePath: persistedImagePath,
          videoPath: persistedVideoPath,
          audioPath: persistedAudioPath,
          noteImagePath: persistedNoteImagePath,
        }
      );

      const updated = isDesktopApp
        ? await invoke<Content>("update_content", {
            input: updateInput,
          })
        : {
            ...editingContent,
            ...updateInput,
            updated_at: Date.now(),
          };

      const parsedTags = parseTagsInput(tagsInput);
      let updatedWithTags = isDesktopApp ? updated : { ...updated, tags: parsedTags };
      if (isDesktopApp) {
        try {
          updatedWithTags = await setContentTags(editingContentId, parsedTags);
        } catch (error) {
          console.error("Failed to save content tags after update:", error);
          updatedWithTags = {
            ...updated,
            tags: editingContent.tags ?? [],
          };
        }
      }

      const updates = {
        text_value: updatedWithTags.text_value,
        image_path: updatedWithTags.image_path,
        video_path: updatedWithTags.video_path,
        audio_path: updatedWithTags.audio_path,
        note_text: updatedWithTags.note_text,
        note_image_path: updatedWithTags.note_image_path,
        tags: updatedWithTags.tags,
        updated_at: updatedWithTags.updated_at,
      };

      updateContent(editingContentId, updates);
      updateAppContent(editingContentId, updates);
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
    noteImagePath,
    noteImagePreviewUrl,
    selectedNoteImageFile,
    tagsInput,
    updateContent,
    updateAppContent,
    handleClose,
    isDesktopApp,
  ]);

  const displayImagePreviewSrc = resolvePreviewSource(imagePreviewUrl);
  const displayNoteImagePreviewSrc = resolvePreviewSource(noteImagePreviewUrl);
  const displayVideoPreviewSrc = resolvePreviewSource(videoPreviewUrl);
  const displayAudioPreviewSrc = resolvePreviewSource(audioPreviewUrl);

  useEffect(() => {
    if (
      previewImageSrc &&
      previewImageSrc !== displayImagePreviewSrc &&
      previewImageSrc !== displayNoteImagePreviewSrc
    ) {
      closeImagePreview();
    }
  }, [previewImageSrc, displayImagePreviewSrc, displayNoteImagePreviewSrc, closeImagePreview]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== displayVideoPreviewSrc) {
      closeVideoPreview();
    }
  }, [previewVideoSrc, displayVideoPreviewSrc, closeVideoPreview]);

  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== displayAudioPreviewSrc) {
      closeAudioPreview();
    }
  }, [previewAudioSrc, displayAudioPreviewSrc, closeAudioPreview]);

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

  const contentType = editingContent.content_type;
  const { icon: ContentTypeIcon, label: contentTypeLabel } = getContentTypeMeta(contentType);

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
  }

  return (
    <>
      <ModalTemplate
        isOpen={isEditContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSave}
        isConfirmShortcutDisabled={isSaveDisabled}
        title="Edit Content"
        maxWidth="lg"
        footer={
          <ModalActions>
            <ModalButton variant="surface" onClick={handleClose}>
              Cancel
            </ModalButton>
            <ModalButton variant="secondary" onClick={handleSave} disabled={isSaveDisabled}>
              <span>Save</span>
            </ModalButton>
          </ModalActions>
        }
      >
        <div className="flex items-center gap-1.5 p-4 bg-surface rounded-xl">
          <ContentTypeIcon className="w-5 h-5 text-secondary" />
          <span className="text-sm font-semibold">{contentTypeLabel}</span>
          <span className="ml-auto text-sm text-foreground-variant">
            ID: {getContentDisplayId(editingContent)}
          </span>
        </div>

        {contentType === "text" && (
          <div className="space-y-2.5">
            <TextareaWithExpandButton
              value={textContent}
              onChange={setTextContent}
              placeholder="Enter text content..."
              source="edit"
            />
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm text-foreground">Image Note (Optional)</p>
                {noteImagePreviewUrl && (
                  <button
                    type="button"
                    className="text-sm text-foreground hover:text-secondary transition-colors duration-200"
                    onClick={handleRemoveNoteImage}
                  >
                    Remove
                  </button>
                )}
              </div>
              <input
                ref={noteImageInputRef}
                type="file"
                accept="image/*"
                onChange={handleNoteImageSelect}
                className="hidden"
                id="note-image-upload-edit"
              />
              {noteImagePreviewUrl ? (
                <div className="flex items-center justify-center gap-2 w-full h-20 rounded-xl bg-surface">
                  <button
                    type="button"
                    onClick={() => openImagePreview(displayNoteImagePreviewSrc)}
                    aria-label="Open note image preview"
                    className="rounded-sm perfect-flat"
                  >
                    <img
                      src={displayNoteImagePreviewSrc}
                      alt="Note preview"
                      className="max-h-14 object-cover rounded-sm"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => noteImageInputRef.current?.click()}
                    className="text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200"
                  >
                    Click to change
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="note-image-upload-edit"
                  className="flex items-center justify-center gap-2 text-center w-full h-20 rounded-xl bg-surface cursor-pointer"
                >
                  <Upload className="w-5 h-5 text-foreground-variant" />
                  <span className="text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                    Upload new note image
                  </span>
                </label>
              )}
            </div>
          </div>
        )}

        {contentType !== "text" && (
          <div className="space-y-4">
            {contentType === "image" && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileSelect}
                  className="hidden"
                  id="image-upload-edit"
                />
                {imagePreviewUrl ? (
                  <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                    <button
                      type="button"
                      onClick={() => openImagePreview(displayImagePreviewSrc)}
                      aria-label="Open image preview"
                      className="rounded-sm perfect-flat"
                    >
                      <img
                        src={displayImagePreviewSrc}
                        alt="Preview"
                        className="max-h-24 object-contain rounded-sm"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-2 text-sm text-foreground-variant hover:text-foreground transition-colors duration-200"
                    >
                      Click to change
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="image-upload-edit"
                    className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                  >
                    <Upload className="w-10 h-10 text-foreground-variant" />
                    <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                      Upload new image
                    </span>
                  </label>
                )}
              </>
            )}

            {contentType === "video" && (
              <>
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  onChange={handleVideoSelect}
                  className="hidden"
                  id="video-upload-edit"
                />
                {displayVideoPreviewSrc ? (
                  <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                    <button
                      type="button"
                      onClick={() => openVideoPreview(displayVideoPreviewSrc)}
                      aria-label="Open video preview"
                      className="group relative rounded-sm perfect-flat"
                    >
                      <video
                        src={displayVideoPreviewSrc}
                        muted
                        playsInline
                        preload="metadata"
                        className="max-h-24 object-contain rounded-sm"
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
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      aria-label="Click to change video"
                      className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
                    >
                      Click to change
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="video-upload-edit"
                    className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                  >
                    <Upload className="w-10 h-10 text-foreground-variant" />
                    <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                      Upload new video
                    </span>
                  </label>
                )}
              </>
            )}

            {contentType === "audio" && (
              <>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioSelect}
                  className="hidden"
                  id="audio-upload-edit"
                />
                {audioPath ? (
                  <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                    <button
                      type="button"
                      onClick={() => openAudioPreview(displayAudioPreviewSrc)}
                      aria-label="Open audio preview"
                      className="group relative h-24 w-24 rounded-md overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.25)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.85)_70%,_rgba(0,0,0,0.95)_100%)]"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-500/50 to-zinc-700/10"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 flex items-center justify-center"
                      >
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
                    <button
                      type="button"
                      onClick={() => audioInputRef.current?.click()}
                      className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
                    >
                      Click to change
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="audio-upload-edit"
                    className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                  >
                    <Upload className="w-10 h-10 text-foreground-variant" />
                    <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                      Upload new audio
                    </span>
                  </label>
                )}
              </>
            )}

            <div className="space-y-2">
              <p className="text-sm text-foreground">Text Note (Optional)</p>
              <InputWithExpandButton
                value={noteText}
                onChange={setNoteText}
                placeholder={getNotePlaceholder(contentType)}
                source="edit"
                className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
              />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-sm text-foreground">Tags (Optional)</p>
          <input
            type="text"
            value={tagsInput}
            onChange={(event) => setTagsInput(event.target.value)}
            placeholder="e.g. work, invoice, urgent"
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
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
