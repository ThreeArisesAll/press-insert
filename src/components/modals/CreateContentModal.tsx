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

type ContentType = Content["content_type"];

type CreateContentInput = {
  library_id: number;
  content_type: ContentType;
  text_value: string | null;
  image_path: string | null;
  video_path: string | null;
  audio_path: string | null;
  note_text: string | null;
  note_image_path: string | null;
};

type PersistedPaths = {
  imagePath: string | null;
  videoPath: string | null;
  audioPath: string | null;
  noteImagePath: string | null;
};

type TabConfig = {
  type: ContentType;
  label: string;
  Icon: typeof Type;
  className: string;
};

const CONTENT_TYPE_TABS: TabConfig[] = [
  { type: "text", label: "Text", Icon: Type, className: "rounded-l-xl" },
  { type: "image", label: "Image", Icon: ImageIcon, className: "" },
  { type: "video", label: "Video", Icon: VideoIcon, className: "" },
  { type: "audio", label: "Audio", Icon: AudioIcon, className: "rounded-r-xl" },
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
  persistedPaths: PersistedPaths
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
        note_text: null,
        note_image_path: persistedPaths.noteImagePath,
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
        note_image_path: null,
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
        note_image_path: null,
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
        note_image_path: null,
      };
  }
}

function buildLocalContent(
  now: number,
  displayId: number,
  position: number,
  tags: string[],
  input: CreateContentInput
): Content {
  return {
    id: now,
    display_id: displayId,
    library_id: input.library_id,
    content_type: input.content_type,
    text_value: input.text_value,
    image_path: input.image_path,
    video_path: input.video_path,
    audio_path: input.audio_path,
    note_text: input.note_text,
    note_image_path: input.note_image_path,
    tags,
    is_starred: false,
    position,
    created_at: now,
    updated_at: now,
  };
}

function getNotePlaceholder(contentType: Exclude<ContentType, "text">): string {
  switch (contentType) {
    case "image":
      return "Enter image note...";
    case "video":
      return "Enter video note...";
    case "audio":
      return "Enter audio note...";
  }
}

export function CreateContentModal(): React.JSX.Element {
  const { isCreateContentModalOpen, closeCreateContentModal } = useModalStore();
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const setLastAddedContentId = useContentStore((s) => s.setLastAddedContentId);
  const isDesktopApp = isTauriEnvironment();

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
    clearFileInput(noteImageInputRef);
  }, []);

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
    closeAllPreviewDialogs();
    clearAllFileInputs();
  }, [
    imagePreviewUrl,
    videoPreviewUrl,
    audioPreviewUrl,
    noteImagePreviewUrl,
    closeAllPreviewDialogs,
    clearAllFileInputs,
  ]);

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
      closeImagePreview();
    }
  }, [previewImageSrc, imagePreviewUrl, noteImagePreviewUrl, closeImagePreview]);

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

      revokeBlobUrl(videoPreviewUrl);
      setSelectedVideoFile(file);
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
      setAudioPreviewUrl(URL.createObjectURL(file));
      closeAudioPreview();
    },
    [audioPreviewUrl, closeAudioPreview]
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

  const handleSubmit = useCallback(async () => {
    if (selectedLibraryId === null) {
      return;
    }

    const parsedTags = parseTagsInput(tagsInput);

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
    let persistedNoteImagePath: string | null = null;
    if (contentType === "text" && noteImagePreviewUrl) {
      try {
        if (isDesktopApp) {
          if (!selectedNoteImageFile) {
            return;
          }

          persistedNoteImagePath = await saveContentImageFile(selectedNoteImageFile);
        } else {
          persistedNoteImagePath = noteImagePreviewUrl;
        }
      } catch (error) {
        console.error("Failed to persist note image file:", error);
        return;
      }
    }

    const createInput = buildCreateInput(selectedLibraryId, contentType, textContent, noteText, {
      imagePath: persistedImagePath,
      videoPath: persistedVideoPath,
      audioPath: persistedAudioPath,
      noteImagePath: persistedNoteImagePath,
    });

    if (isDesktopApp) {
      try {
        const newContent = await invoke<Content>("create_content", {
          input: createInput,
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

    const now = Date.now();
    const existingContents = useContentStore.getState().contents;
    const nextDisplayId =
      existingContents.reduce(
        (maxId, content) => Math.max(maxId, content.display_id ?? content.id),
        0
      ) + 1;
    const insertionPosition = getHeadInsertionPosition(existingContents, selectedLibraryId);
    const newContent = buildLocalContent(
      now,
      nextDisplayId,
      insertionPosition,
      parsedTags,
      createInput
    );

    if (
      (contentType === "text" && !textContent.trim()) ||
      (contentType === "image" && !persistedImagePath) ||
      (contentType === "video" && !persistedVideoPath) ||
      (contentType === "audio" && !persistedAudioPath)
    ) {
      return;
    }

    insertContentToStores(newContent);
    setLastAddedContentId(newContent.id);
    setSelectedContentIdInStores(newContent.id);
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
    noteImagePreviewUrl,
    selectedNoteImageFile,
    selectedLibraryId,
    getHeadInsertionPosition,
    insertContentToStores,
    setLastAddedContentId,
    handleClose,
    isDesktopApp,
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
  }

  let contentFields: React.JSX.Element;
  if (contentType === "text") {
    contentFields = (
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
                Click to change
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
    );
  } else {
    let mediaSection: React.JSX.Element;

    if (contentType === "image") {
      mediaSection = (
        <>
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
                Click to change
              </button>
            </div>
          ) : (
            <label
              htmlFor="image-upload"
              className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
            >
              <Upload className="w-10 h-10 text-foreground-variant" />
              <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                Click to upload image file
              </span>
            </label>
          )}
        </>
      );
    } else if (contentType === "video") {
      mediaSection = (
        <>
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
                aria-label="Click to change video"
                className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
              >
                Click to change
              </button>
            </div>
          ) : (
            <label
              htmlFor="video-upload"
              className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
            >
              <Upload className="w-10 h-10 text-foreground-variant" />
              <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                Click to upload video file
              </span>
            </label>
          )}
        </>
      );
    } else {
      mediaSection = (
        <>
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
                Click to change
              </button>
            </div>
          ) : (
            <label
              htmlFor="audio-upload"
              className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
            >
              <Upload className="w-10 h-10 text-foreground-variant" />
              <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                Click to upload audio file
              </span>
            </label>
          )}
        </>
      );
    }

    contentFields = (
      <div className="space-y-4">
        {mediaSection}
        <div className="space-y-2">
          <p className="text-sm text-foreground">Text Note (Optional)</p>
          <InputWithExpandButton
            value={noteText}
            onChange={setNoteText}
            placeholder={getNotePlaceholder(contentType)}
            source="create"
            className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
        </div>
      </div>
    );
  }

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
        <div className="flex">
          {CONTENT_TYPE_TABS.map(({ type, label, Icon, className }) => (
            <button
              key={type}
              type="button"
              onClick={() => setContentType(type)}
              className={[
                "flex-1 flex items-center justify-center gap-1.5 p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm",
                className,
                contentType === type ? "bg-primary" : "bg-surface hover:bg-surface-variant",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="w-full">{contentFields}</div>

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
