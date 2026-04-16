import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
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

/**
 * EditContentModal Component
 * Modal for editing existing content
 */
export const EditContentModal: React.FC = () => {
  const { isEditContentModalOpen, closeEditContentModal, editingContentId } = useModalStore();
  const contents = useContentStore((s) => s.contents);
  const updateContent = useContentStore((s) => s.updateContent);
  const updateAppContent = useAppStore((state) => state.updateContent);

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

  // Get content being edited
  const editingContent = contents.find((c) => c.id === editingContentId);

  // Initialize form data
  useEffect(() => {
    if (editingContent) {
      if (editingContent.content_type === "text") {
        setTextContent(editingContent.text_value || "");
        const currentNoteImagePath = editingContent.note_image_path || "";
        setNoteImagePath(currentNoteImagePath);
        setNoteImagePreviewUrl(currentNoteImagePath);
        setSelectedNoteImageFile(null);
        setNoteText("");
        setVideoPath("");
        setVideoPreviewUrl("");
        setSelectedVideoFile(null);
        setAudioPath("");
        setSelectedAudioFile(null);
        setAudioPreviewUrl("");
      } else if (editingContent.content_type === "image") {
        const currentImagePath = editingContent.image_path || "";
        setImagePath(currentImagePath);
        setImagePreviewUrl(currentImagePath);
        setSelectedImageFile(null);
        setNoteText(editingContent.note_text || "");
        setNoteImagePath("");
        setNoteImagePreviewUrl("");
        setSelectedNoteImageFile(null);
        setVideoPath("");
        setVideoPreviewUrl("");
        setSelectedVideoFile(null);
        setAudioPath("");
        setSelectedAudioFile(null);
        setAudioPreviewUrl("");
      } else if (editingContent.content_type === "video") {
        const currentVideoPath = editingContent.video_path || "";
        setVideoPath(currentVideoPath);
        setVideoPreviewUrl(currentVideoPath);
        setSelectedVideoFile(null);
        setTextContent("");
        setNoteText(editingContent.note_text || "");
        setImagePath("");
        setImagePreviewUrl("");
        setSelectedImageFile(null);
        setNoteImagePath("");
        setNoteImagePreviewUrl("");
        setSelectedNoteImageFile(null);
        setAudioPath("");
        setSelectedAudioFile(null);
        setAudioPreviewUrl("");
      } else if (editingContent.content_type === "audio") {
        const currentAudioPath = editingContent.audio_path || "";
        setAudioPath(currentAudioPath);
        setSelectedAudioFile(null);
        setAudioPreviewUrl(currentAudioPath);
        setTextContent("");
        setNoteText(editingContent.note_text || "");
        setImagePath("");
        setImagePreviewUrl("");
        setSelectedImageFile(null);
        setVideoPath("");
        setVideoPreviewUrl("");
        setSelectedVideoFile(null);
        setNoteImagePath("");
        setNoteImagePreviewUrl("");
        setSelectedNoteImageFile(null);
      }
      setTagsInput(formatTagsInput(editingContent.tags));
      setIsImagePreviewDialogOpen(false);
      setPreviewImageSrc("");
      setIsVideoPreviewDialogOpen(false);
      setPreviewVideoSrc("");
      setIsAudioPreviewDialogOpen(false);
      setPreviewAudioSrc("");
    }
  }, [editingContent]);

  // Reset form
  const resetForm = useCallback(() => {
    revokeBlobUrl(imagePreviewUrl);
    revokeBlobUrl(videoPreviewUrl);
    revokeBlobUrl(audioPreviewUrl);
    revokeBlobUrl(noteImagePreviewUrl);
    setTextContent("");
    setNoteText("");
    setTagsInput("");
    setImagePath("");
    setImagePreviewUrl("");
    setSelectedImageFile(null);
    setVideoPath("");
    setVideoPreviewUrl("");
    setSelectedVideoFile(null);
    setAudioPath("");
    setSelectedAudioFile(null);
    setAudioPreviewUrl("");
    setNoteImagePath("");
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
    if (noteImageInputRef.current) {
      noteImageInputRef.current.value = "";
    }
    if (videoInputRef.current) {
      videoInputRef.current.value = "";
    }
    if (audioInputRef.current) {
      audioInputRef.current.value = "";
    }
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl, noteImagePreviewUrl]);

  // Close modal
  const handleClose = useCallback(() => {
    resetForm();
    closeEditContentModal();
  }, [resetForm, closeEditContentModal]);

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

  const handleVideoSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        revokeBlobUrl(videoPreviewUrl);
        const previewUrl = URL.createObjectURL(file);
        setSelectedVideoFile(file);
        setVideoPath(file.name || "video");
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
        setAudioPath(file.name || "audio");
        setAudioPreviewUrl(previewUrl);
        setIsAudioPreviewDialogOpen(false);
        setPreviewAudioSrc("");
      }
    },
    [audioPreviewUrl]
  );

  const handleRemoveNoteImage = useCallback(() => {
    revokeBlobUrl(noteImagePreviewUrl);
    setNoteImagePath("");
    setNoteImagePreviewUrl("");
    setSelectedNoteImageFile(null);
    setIsImagePreviewDialogOpen(false);
    setPreviewImageSrc("");
    if (noteImageInputRef.current) {
      noteImageInputRef.current.value = "";
    }
  }, [noteImagePreviewUrl]);

  useEffect(() => {
    return () => {
      revokeBlobUrl(imagePreviewUrl);
      revokeBlobUrl(videoPreviewUrl);
      revokeBlobUrl(audioPreviewUrl);
      revokeBlobUrl(noteImagePreviewUrl);
    };
  }, [imagePreviewUrl, videoPreviewUrl, audioPreviewUrl, noteImagePreviewUrl]);

  // Handle save
  const handleSave = useCallback(async () => {
    if (editingContentId === null || !editingContent) {
      return;
    }

    try {
      let persistedImagePath = imagePath;
      if (editingContent.content_type === "image" && selectedImageFile) {
        if (isTauriEnvironment()) {
          persistedImagePath = await saveContentImageFile(selectedImageFile);
        } else {
          persistedImagePath = imagePreviewUrl;
        }
      }
      let persistedVideoPath = videoPath;
      if (editingContent.content_type === "video" && selectedVideoFile) {
        if (isTauriEnvironment()) {
          persistedVideoPath = await saveContentVideoFile(selectedVideoFile);
        } else {
          persistedVideoPath = selectedVideoFile.name || "video";
        }
      }
      let persistedAudioPath = audioPath;
      if (editingContent.content_type === "audio" && selectedAudioFile) {
        if (isTauriEnvironment()) {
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
          if (isTauriEnvironment()) {
            persistedNoteImagePath = await saveContentImageFile(selectedNoteImageFile);
          } else {
            persistedNoteImagePath = noteImagePreviewUrl;
          }
        } else {
          persistedNoteImagePath = noteImagePreviewUrl;
        }
      }

      const nextTextValue = editingContent.content_type === "text" ? textContent : null;
      const nextImagePath = editingContent.content_type === "image" ? persistedImagePath : null;
      const nextVideoPath = editingContent.content_type === "video" ? persistedVideoPath : null;
      const nextAudioPath = editingContent.content_type === "audio" ? persistedAudioPath : null;
      const nextNoteText =
        editingContent.content_type === "image" ||
        editingContent.content_type === "video" ||
        editingContent.content_type === "audio"
          ? noteText.trim() || null
          : null;
      const nextNoteImagePath =
        editingContent.content_type === "text" ? persistedNoteImagePath || null : null;

      const updated = isTauriEnvironment()
        ? await invoke<Content>("update_content", {
            input: {
              id: editingContentId,
              text_value: nextTextValue,
              image_path: nextImagePath,
              video_path: nextVideoPath,
              audio_path: nextAudioPath,
              note_text: nextNoteText,
              note_image_path: nextNoteImagePath,
            },
          })
        : {
            ...editingContent,
            text_value: nextTextValue,
            image_path: nextImagePath,
            video_path: nextVideoPath,
            audio_path: nextAudioPath,
            note_text: nextNoteText,
            note_image_path: nextNoteImagePath,
            updated_at: Date.now(),
          };

      const parsedTags = parseTagsInput(tagsInput);
      let updatedWithTags = isTauriEnvironment() ? updated : { ...updated, tags: parsedTags };
      if (isTauriEnvironment()) {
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
  ]);

  const displayImagePreviewSrc = useMemo(() => {
    if (!imagePreviewUrl) return "";
    return resolveImageSrc(imagePreviewUrl);
  }, [imagePreviewUrl]);
  const displayNoteImagePreviewSrc = useMemo(() => {
    if (!noteImagePreviewUrl) return "";
    return resolveImageSrc(noteImagePreviewUrl);
  }, [noteImagePreviewUrl]);
  const displayVideoPreviewSrc = useMemo(() => {
    if (!videoPreviewUrl) return "";
    return resolveImageSrc(videoPreviewUrl);
  }, [videoPreviewUrl]);
  const displayAudioPreviewSrc = useMemo(() => {
    if (!audioPreviewUrl) return "";
    return resolveImageSrc(audioPreviewUrl);
  }, [audioPreviewUrl]);

  useEffect(() => {
    if (
      previewImageSrc &&
      previewImageSrc !== displayImagePreviewSrc &&
      previewImageSrc !== displayNoteImagePreviewSrc
    ) {
      setIsImagePreviewDialogOpen(false);
      setPreviewImageSrc("");
    }
  }, [previewImageSrc, displayImagePreviewSrc, displayNoteImagePreviewSrc]);

  useEffect(() => {
    if (previewVideoSrc && previewVideoSrc !== displayVideoPreviewSrc) {
      setIsVideoPreviewDialogOpen(false);
      setPreviewVideoSrc("");
    }
  }, [previewVideoSrc, displayVideoPreviewSrc]);

  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== displayAudioPreviewSrc) {
      setIsAudioPreviewDialogOpen(false);
      setPreviewAudioSrc("");
    }
  }, [previewAudioSrc, displayAudioPreviewSrc]);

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

  if (!editingContent) {
    return null;
  }

  const isSaveDisabled =
    (editingContent.content_type === "text" && !textContent.trim()) ||
    (editingContent.content_type === "image" && !imagePreviewUrl) ||
    (editingContent.content_type === "video" && !videoPath) ||
    (editingContent.content_type === "audio" && !audioPath);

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
        {/* Content type indicator */}
        <div className="flex items-center gap-1.5 p-4 bg-surface rounded-xl">
          {editingContent.content_type === "text" ? (
            <>
              <Type className="w-5 h-5 text-secondary" />
              <span className="text-sm font-semibold">Text</span>
            </>
          ) : editingContent.content_type === "image" ? (
            <>
              <ImageIcon className="w-5 h-5 text-secondary" />
              <span className="text-sm font-semibold">Image</span>
            </>
          ) : editingContent.content_type === "audio" ? (
            <>
              <AudioIcon className="w-5 h-5 text-secondary" />
              <span className="text-sm font-semibold">Audio</span>
            </>
          ) : (
            <>
              <VideoIcon className="w-5 h-5 text-secondary" />
              <span className="text-sm font-semibold">Video</span>
            </>
          )}
          <span className="ml-auto text-sm text-foreground-variant">
            ID: {getContentDisplayId(editingContent)}
          </span>
        </div>

        {/* Text input */}
        {editingContent.content_type === "text" && (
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
                    Click to change note image
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="note-image-upload-edit"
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
        )}

        {/* Image upload */}
        {editingContent.content_type === "image" && (
          <div className="space-y-4">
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
                  Click to change image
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
            <div className="space-y-2">
              <p className="text-sm text-foreground">Text Note (Optional)</p>
              <InputWithExpandButton
                value={noteText}
                onChange={setNoteText}
                placeholder="Enter image note..."
                source="edit"
                className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
              />
            </div>
          </div>
        )}

        {/* Video upload */}
        {editingContent.content_type === "video" && (
          <div className="space-y-4">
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
                  className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
                >
                  Click to change video
                </button>
              </div>
            ) : (
              <label
                htmlFor="video-upload-edit"
                className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
              >
                <Upload className="w-10 h-10 text-foreground-variant" />
                <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                  Upload video
                </span>
              </label>
            )}
            <div className="space-y-2">
              <p className="text-sm text-foreground">Text Note (Optional)</p>
              <InputWithExpandButton
                value={noteText}
                onChange={setNoteText}
                placeholder="Enter video note..."
                source="edit"
                className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
              />
            </div>
          </div>
        )}

        {/* Audio upload */}
        {editingContent.content_type === "audio" && (
          <div className="space-y-4">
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
                  Click to change audio
                </button>
              </div>
            ) : (
              <label
                htmlFor="audio-upload-edit"
                className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
              >
                <Upload className="w-10 h-10 text-foreground-variant" />
                <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
                  Upload audio
                </span>
              </label>
            )}
            <div className="space-y-2">
              <p className="text-sm text-foreground">Text Note (Optional)</p>
              <InputWithExpandButton
                value={noteText}
                onChange={setNoteText}
                placeholder="Enter audio note..."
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
};
