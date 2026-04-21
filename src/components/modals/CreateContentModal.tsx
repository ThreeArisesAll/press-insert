import React, { useState, useRef, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore, useLibraryStore, useAppStore } from "../../store";
import { setSelectedContentIdInStores } from "../../store/selectedContentSync";
import { Type, Image as ImageIcon, Video as VideoIcon, Audio as AudioIcon, Upload } from "../icons";
import ModalTemplate, { ModalActions, ModalButton } from "./ModalTemplate";
import ImagePreviewDialog from "./ImagePreviewDialog";
import VideoPreviewDialog from "./VideoPreviewDialog";
import AudioPreviewDialog from "./AudioPreviewDialog";
import { TextareaWithExpandButton, InputWithExpandButton } from "./TextareaWithExpandButton";
import type { Content } from "../../types";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { getContents, setContentTags } from "../../api/tauri";
import {
  revokeBlobUrl,
  saveContentAudioFile,
  saveContentImageFile,
  saveContentVideoFile,
} from "../../utils/contentImage";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { parseTagsInput } from "../../utils/tags";

/**
 * CreateContentModal Component
 * Modal for creating new content, supporting text/image/video/audio types
 */
export const CreateContentModal: React.FC = () => {
  const { isCreateContentModalOpen, closeCreateContentModal } = useModalStore();
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const setLastAddedContentId = useContentStore((s) => s.setLastAddedContentId);

  const [contentType, setContentType] = useState<"text" | "image" | "video" | "audio">("text");
  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>("");
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>("");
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
  const latestImagePreviewUrlRef = useRef<string>("");
  const latestVideoPreviewUrlRef = useRef<string>("");
  const latestAudioPreviewUrlRef = useRef<string>("");
  const latestNoteImagePreviewUrlRef = useRef<string>("");

  // Reset form
  const resetForm = useCallback(() => {
    revokeBlobUrl(imagePreviewUrl);
    revokeBlobUrl(videoPreviewUrl);
    revokeBlobUrl(audioPreviewUrl);
    revokeBlobUrl(noteImagePreviewUrl);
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
    setNoteImagePreviewUrl("");
    setSelectedNoteImageFile(null);
    setIsImagePreviewDialogOpen(false);
    setPreviewImageSrc("");
    setIsVideoPreviewDialogOpen(false);
    setPreviewVideoSrc("");
    setIsAudioPreviewDialogOpen(false);
    setPreviewAudioSrc("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (videoInputRef.current) {
      videoInputRef.current.value = "";
    }
    if (audioInputRef.current) {
      audioInputRef.current.value = "";
    }
    if (noteImageInputRef.current) {
      noteImageInputRef.current.value = "";
    }
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl, noteImagePreviewUrl]);

  // Close modal
  const handleClose = useCallback(() => {
    resetForm();
    closeCreateContentModal();
  }, [resetForm, closeCreateContentModal]);

  // Handle file selection
  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        revokeBlobUrl(imagePreviewUrl);
        const url = URL.createObjectURL(file);
        setImagePreviewUrl(url);
        setSelectedImageFile(file);
        setIsImagePreviewDialogOpen(false);
        setPreviewImageSrc("");
      }
    },
    [imagePreviewUrl]
  );

  const handleNoteImageSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        revokeBlobUrl(noteImagePreviewUrl);
        const url = URL.createObjectURL(file);
        setNoteImagePreviewUrl(url);
        setSelectedNoteImageFile(file);
        setIsImagePreviewDialogOpen(false);
        setPreviewImageSrc("");
      }
    },
    [noteImagePreviewUrl]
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
    latestNoteImagePreviewUrlRef.current = noteImagePreviewUrl;
  }, [noteImagePreviewUrl]);

  useEffect(() => {
    if (
      previewImageSrc &&
      previewImageSrc !== imagePreviewUrl &&
      previewImageSrc !== noteImagePreviewUrl
    ) {
      setIsImagePreviewDialogOpen(false);
      setPreviewImageSrc("");
    }
  }, [previewImageSrc, imagePreviewUrl, noteImagePreviewUrl]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== videoPreviewUrl) {
      setIsVideoPreviewDialogOpen(false);
      setPreviewVideoSrc("");
    }
  }, [previewVideoSrc, videoPreviewUrl]);

  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== audioPreviewUrl) {
      setIsAudioPreviewDialogOpen(false);
      setPreviewAudioSrc("");
    }
  }, [previewAudioSrc, audioPreviewUrl]);

  const openImagePreview = useCallback((src: string) => {
    if (!src) return;
    setPreviewImageSrc(src);
    setIsImagePreviewDialogOpen(true);
  }, []);

  const openVideoPreview = useCallback((src: string) => {
    if (!src) return;
    setPreviewVideoSrc(src);
    setIsVideoPreviewDialogOpen(true);
  }, []);

  const openAudioPreview = useCallback((src: string) => {
    if (!src) return;
    setPreviewAudioSrc(src);
    setIsAudioPreviewDialogOpen(true);
  }, []);

  const handleVideoSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        revokeBlobUrl(videoPreviewUrl);
        const previewUrl = URL.createObjectURL(file);
        setSelectedVideoFile(file);
        setVideoPreviewUrl(previewUrl);
        setIsVideoPreviewDialogOpen(false);
        setPreviewVideoSrc("");
      }
    },
    [videoPreviewUrl]
  );

  const handleAudioSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        revokeBlobUrl(audioPreviewUrl);
        const previewUrl = URL.createObjectURL(file);
        setSelectedAudioFile(file);
        setAudioPreviewUrl(previewUrl);
        setIsAudioPreviewDialogOpen(false);
        setPreviewAudioSrc("");
      }
    },
    [audioPreviewUrl]
  );

  useEffect(() => {
    return () => {
      revokeBlobUrl(latestImagePreviewUrlRef.current);
      revokeBlobUrl(latestVideoPreviewUrlRef.current);
      revokeBlobUrl(latestAudioPreviewUrlRef.current);
      revokeBlobUrl(latestNoteImagePreviewUrlRef.current);
    };
  }, []);

  const getHeadInsertionPosition = useCallback(
    (existingContents: Content[], libraryId: number): number => {
      const libraryContents = existingContents.filter(
        (content) => content.library_id === libraryId
      );
      const nonStarredContents = libraryContents.filter((content) => !content.is_starred);
      if (nonStarredContents.length > 0) {
        return Math.min(...nonStarredContents.map((content) => content.position));
      }
      const maxPosition = libraryContents.reduce(
        (max, content) => Math.max(max, content.position),
        -1
      );
      return maxPosition + 1;
    },
    []
  );

  const insertContentToStores = useCallback((newContent: Content) => {
    const contentStoreState = useContentStore.getState();
    const appStoreState = useAppStore.getState();

    contentStoreState.setContents(
      insertContentWithPositionShift(contentStoreState.contents, newContent)
    );
    appStoreState.setContents(insertContentWithPositionShift(appStoreState.contents, newContent));
  }, []);

  // Handle submit
  const handleSubmit = useCallback(async () => {
    if (selectedLibraryId === null) return;
    const parsedTags = parseTagsInput(tagsInput);

    let persistedImagePath: string | null = null;
    if (contentType === "image") {
      if (!imagePreviewUrl) return;

      try {
        if (isTauriEnvironment()) {
          if (!selectedImageFile) return;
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
      if (!selectedVideoFile) return;

      try {
        if (isTauriEnvironment()) {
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
      if (!selectedAudioFile) return;

      try {
        if (isTauriEnvironment()) {
          persistedAudioPath = await saveContentAudioFile(selectedAudioFile);
        } else {
          persistedAudioPath = selectedAudioFile.name || "audio";
        }
      } catch (error) {
        console.error("Failed to persist audio file:", error);
        return;
      }
    }
    let persistedNoteImagePath: string | null = null;
    if (contentType === "text" && noteImagePreviewUrl) {
      try {
        if (isTauriEnvironment()) {
          if (!selectedNoteImageFile) return;
          persistedNoteImagePath = await saveContentImageFile(selectedNoteImageFile);
        } else {
          persistedNoteImagePath = noteImagePreviewUrl;
        }
      } catch (error) {
        console.error("Failed to persist note image file:", error);
        return;
      }
    }

    // Check if running in Tauri environment
    if (isTauriEnvironment()) {
      try {
        const newContent = await invoke<Content>("create_content", {
          input: {
            library_id: selectedLibraryId,
            content_type: contentType,
            text_value: contentType === "text" ? textContent : null,
            image_path: contentType === "image" ? persistedImagePath : null,
            video_path: contentType === "video" ? persistedVideoPath : null,
            audio_path: contentType === "audio" ? persistedAudioPath : null,
            note_text:
              contentType === "image" || contentType === "video" || contentType === "audio"
                ? noteText.trim() || null
                : null,
            note_image_path: contentType === "text" ? persistedNoteImagePath : null,
          },
        });

        let contentWithTags = newContent;
        if (parsedTags.length > 0) {
          try {
            contentWithTags = await setContentTags(newContent.id, parsedTags);
          } catch (error) {
            console.error("Failed to save content tags after creation:", error);
          }
        }

        try {
          const refreshedContents = await getContents(selectedLibraryId);
          const contentStoreState = useContentStore.getState();
          const appStoreState = useAppStore.getState();
          contentStoreState.setContents(
            mergeRefreshedLibrariesContents(contentStoreState.contents, refreshedContents)
          );
          appStoreState.setContents(
            mergeRefreshedLibrariesContents(appStoreState.contents, refreshedContents)
          );
        } catch (refreshError) {
          console.error("Failed to refresh library after content creation:", refreshError);
          insertContentToStores(contentWithTags);
        }
        setLastAddedContentId(contentWithTags.id);
        setSelectedContentIdInStores(contentWithTags.id);
        handleClose();
        return;
      } catch (error) {
        console.error("Failed to create content via backend:", error);
        return;
      }
    }

    // Fallback: Create content locally (browser mode only)
    const now = Date.now();
    const existingContents = useContentStore.getState().contents;
    const nextDisplayId =
      existingContents.reduce(
        (maxId, content) => Math.max(maxId, content.display_id ?? content.id),
        0
      ) + 1;
    const insertionPosition = getHeadInsertionPosition(existingContents, selectedLibraryId);

    if (contentType === "text" && textContent.trim()) {
      const newContent = {
        id: now,
        display_id: nextDisplayId,
        library_id: selectedLibraryId,
        content_type: "text" as const,
        text_value: textContent,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        note_image_path: persistedNoteImagePath,
        tags: parsedTags,
        is_starred: false,
        position: insertionPosition,
        created_at: now,
        updated_at: now,
      };
      insertContentToStores(newContent);
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
      handleClose();
    } else if (contentType === "image" && persistedImagePath) {
      const newContent = {
        id: now,
        display_id: nextDisplayId,
        library_id: selectedLibraryId,
        content_type: "image" as const,
        text_value: null,
        image_path: persistedImagePath,
        video_path: null,
        audio_path: null,
        note_text: noteText.trim() || null,
        note_image_path: null,
        tags: parsedTags,
        is_starred: false,
        position: insertionPosition,
        created_at: now,
        updated_at: now,
      };
      insertContentToStores(newContent);
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
      handleClose();
    } else if (contentType === "video" && persistedVideoPath) {
      const newContent = {
        id: now,
        display_id: nextDisplayId,
        library_id: selectedLibraryId,
        content_type: "video" as const,
        text_value: null,
        image_path: null,
        video_path: persistedVideoPath,
        audio_path: null,
        note_text: noteText.trim() || null,
        note_image_path: null,
        tags: parsedTags,
        is_starred: false,
        position: insertionPosition,
        created_at: now,
        updated_at: now,
      };
      insertContentToStores(newContent);
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
      handleClose();
    } else if (contentType === "audio" && persistedAudioPath) {
      const newContent = {
        id: now,
        display_id: nextDisplayId,
        library_id: selectedLibraryId,
        content_type: "audio" as const,
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: persistedAudioPath,
        note_text: noteText.trim() || null,
        note_image_path: null,
        tags: parsedTags,
        is_starred: false,
        position: insertionPosition,
        created_at: now,
        updated_at: now,
      };
      insertContentToStores(newContent);
      setLastAddedContentId(newContent.id);
      setSelectedContentIdInStores(newContent.id);
      handleClose();
    }
  }, [
    contentType,
    textContent,
    noteText,
    tagsInput,
    imagePreviewUrl,
    selectedImageFile,
    selectedVideoFile,
    selectedAudioFile,
    noteImagePreviewUrl,
    selectedNoteImageFile,
    selectedLibraryId,
    getHeadInsertionPosition,
    insertContentToStores,
    setLastAddedContentId,
    handleClose,
  ]);

  const isSubmitDisabled =
    (contentType === "text" && !textContent.trim()) ||
    (contentType === "image" && !imagePreviewUrl) ||
    (contentType === "video" && !selectedVideoFile) ||
    (contentType === "audio" && !selectedAudioFile);

  return (
    <>
      <ModalTemplate
        isOpen={isCreateContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSubmit}
        isConfirmShortcutDisabled={isSubmitDisabled}
        title="Add Content"
        maxWidth="lg"
        footer={
          <ModalActions>
            <ModalButton variant="surface" onClick={handleClose}>
              Cancel
            </ModalButton>
            <ModalButton variant="secondary" onClick={handleSubmit} disabled={isSubmitDisabled}>
              <span>Add</span>
            </ModalButton>
          </ModalActions>
        }
      >
        {/* Content type selection */}
        <div className="flex">
          <button
            type="button"
            onClick={() => setContentType("text")}
            className={`
            flex-1 flex items-center justify-center gap-1.5 p-4 rounded-l-xl
            transition-colors duration-200 perfect-flat text-foreground uppercase text-sm
            ${contentType === "text" ? "bg-primary" : "bg-surface hover:bg-surface-variant"}
          `}
          >
            <Type className="w-4 h-4" />
            <span>Text</span>
          </button>
          <button
            type="button"
            onClick={() => setContentType("image")}
            className={`
            flex-1 flex items-center justify-center gap-1.5 p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm
            ${contentType === "image" ? "bg-primary" : "bg-surface hover:bg-surface-variant"}
          `}
          >
            <ImageIcon className="w-4 h-4" />
            <span>Image</span>
          </button>
          <button
            type="button"
            onClick={() => setContentType("video")}
            className={`
            flex-1 flex items-center justify-center gap-1.5 p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm
            ${contentType === "video" ? "bg-primary" : "bg-surface hover:bg-surface-variant"}
          `}
          >
            <VideoIcon className="w-4 h-4" />
            <span>Video</span>
          </button>
          <button
            type="button"
            onClick={() => setContentType("audio")}
            className={`
            flex-1 flex items-center justify-center gap-1.5 p-4 rounded-r-xl
            transition-colors duration-200 perfect-flat text-foreground uppercase text-sm
            ${contentType === "audio" ? "bg-primary" : "bg-surface hover:bg-surface-variant"}
          `}
          >
            <AudioIcon className="w-4 h-4" />
            <span>Audio</span>
          </button>
        </div>

        {/* Content input area */}
        <div className="w-full">
          {contentType === "text" ? (
            <div className="space-y-2.5">
              <TextareaWithExpandButton
                value={textContent}
                onChange={setTextContent}
                placeholder="Enter text content..."
                source="create"
              />
              <div className="space-y-2">
                <p className="text-sm text-foreground">Image Note (Optional)</p>
                <input
                  ref={noteImageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleNoteImageSelect}
                  className="hidden"
                  hidden
                  id="note-image-upload"
                />
                {noteImagePreviewUrl ? (
                  <div className="flex items-center justify-center gap-2 w-full h-20 rounded-xl bg-surface">
                    <button
                      type="button"
                      onClick={() => openImagePreview(noteImagePreviewUrl)}
                      aria-label="Open note image preview"
                      className="rounded-sm perfect-flat"
                    >
                      <img
                        src={noteImagePreviewUrl}
                        alt="Note preview"
                        className="max-h-14 object-cover rounded-sm"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => noteImageInputRef.current?.click()}
                      className="text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200"
                    >
                      Click to change note image
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="note-image-upload"
                    className="flex items-center justify-center gap-2 text-center w-full h-20 rounded-xl bg-surface cursor-pointer"
                  >
                    <Upload className="w-5 h-5 text-foreground-variant" />
                    <span className="text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                      Click to upload note image
                    </span>
                  </label>
                )}
              </div>
            </div>
          ) : contentType === "image" ? (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                className="hidden"
                hidden
                id="image-upload"
              />
              {imagePreviewUrl ? (
                <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                  <button
                    type="button"
                    onClick={() => openImagePreview(imagePreviewUrl)}
                    aria-label="Open image preview"
                    className="rounded-sm perfect-flat"
                  >
                    <img
                      src={imagePreviewUrl}
                      alt="Preview"
                      className="max-h-24 object-contain rounded-sm"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-2 text-sm text-foreground-variant hover:text-foreground transition-colors duration-200"
                  >
                    Click to change image
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="image-upload"
                  className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                >
                  <Upload className="w-10 h-10 text-foreground-variant" />
                  <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                    Click to upload image
                  </span>
                </label>
              )}
              <div className="space-y-2">
                <p className="text-sm text-foreground">Text Note (Optional)</p>
                <InputWithExpandButton
                  value={noteText}
                  onChange={setNoteText}
                  placeholder="Enter image note..."
                  source="create"
                  className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                />
              </div>
            </div>
          ) : contentType === "video" ? (
            <div className="space-y-4">
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                onChange={handleVideoSelect}
                className="hidden"
                hidden
                id="video-upload"
              />
              {selectedVideoFile && videoPreviewUrl ? (
                <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                  <button
                    type="button"
                    onClick={() => openVideoPreview(videoPreviewUrl)}
                    aria-label="Open video preview"
                    className="group relative rounded-sm perfect-flat"
                  >
                    <video
                      src={videoPreviewUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="max-h-24 object-contain rounded-sm"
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
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
                  >
                    Click to change video
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="video-upload"
                  className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                >
                  <Upload className="w-10 h-10 text-foreground-variant" />
                  <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                    Click to upload video
                  </span>
                </label>
              )}
              <div className="space-y-2">
                <p className="text-sm text-foreground">Text Note (Optional)</p>
                <InputWithExpandButton
                  value={noteText}
                  onChange={setNoteText}
                  placeholder="Enter video note..."
                  source="create"
                  className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                onChange={handleAudioSelect}
                className="hidden"
                hidden
                id="audio-upload"
              />
              {selectedAudioFile ? (
                <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
                  <button
                    type="button"
                    onClick={() => openAudioPreview(audioPreviewUrl)}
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
                    Click to change audio
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="audio-upload"
                  className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
                >
                  <Upload className="w-10 h-10 text-foreground-variant" />
                  <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                    Click to upload audio
                  </span>
                </label>
              )}
              <div className="space-y-2">
                <p className="text-sm text-foreground">Text Note (Optional)</p>
                <InputWithExpandButton
                  value={noteText}
                  onChange={setNoteText}
                  placeholder="Enter audio note..."
                  source="create"
                  className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
                />
              </div>
            </div>
          )}
        </div>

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
};
