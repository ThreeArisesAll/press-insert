import { useCallback, useEffect, useRef, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { revokeBlobUrl, validateMediaFile } from "../../../utils/contentImage";

export type ContentMediaKind = typeof CONTENT_TYPE.IMAGE | typeof CONTENT_TYPE.VIDEO | typeof CONTENT_TYPE.AUDIO;

type UseContentFormMediaStateOptions = {
  /** Whether to call `URL.revokeObjectURL` for blob URLs that get replaced. Defaults to true. */
  revokeOnReplace?: boolean;
};

export type ContentFormMediaState = {
  // Image
  imagePath: string;
  imagePreviewUrl: string;
  selectedImageFile: File | null;
  // Video
  videoPath: string;
  videoPreviewUrl: string;
  selectedVideoFile: File | null;
  // Audio
  audioPath: string;
  audioPreviewUrl: string;
  selectedAudioFile: File | null;
  // File-level validation
  fileTypeError: string;
  // Per-kind preview dialog visibility + source
  isImagePreviewOpen: boolean;
  previewImageSrc: string;
  isVideoPreviewOpen: boolean;
  previewVideoSrc: string;
  isAudioPreviewOpen: boolean;
  previewAudioSrc: string;
};

export type ContentFormMediaActions = {
  /**
   * Validates and stores the selected media file. Returns a localised error
   * message when validation fails, or `null` on success. On failure the
   * file is NOT stored and `fileTypeError` is set.
   */
  selectFile: (kind: ContentMediaKind, file: File) => string | null;
  clearFileInput: (ref: React.RefObject<HTMLInputElement | null>) => void;
  clearSelectedFiles: () => void;
  clearAllFileInputs: (...refs: React.RefObject<HTMLInputElement | null>[]) => void;
  closeAllPreviewDialogs: () => void;
  setFileTypeError: (message: string) => void;
  openImagePreview: (src: string) => void;
  closeImagePreview: () => void;
  setImagePreviewOpen: (open: boolean) => void;
  openVideoPreview: (src: string) => void;
  closeVideoPreview: () => void;
  setVideoPreviewOpen: (open: boolean) => void;
  openAudioPreview: (src: string) => void;
  closeAudioPreview: () => void;
  setAudioPreviewOpen: (open: boolean) => void;
  setImagePreviewUrl: (url: string) => void;
  setVideoPreviewUrl: (url: string) => void;
  setAudioPreviewUrl: (url: string) => void;
  /**
   * Sets imagePath, imagePreviewUrl, and clears the selected file. Used by
   * EditContentModal's `applyFormState` to populate the picker from an
   * existing content record.
   */
  setImagePath: (path: string) => void;
  setVideoPath: (path: string) => void;
  setAudioPath: (path: string) => void;
  setSelectedImageFile: (file: File | null) => void;
  setSelectedVideoFile: (file: File | null) => void;
  setSelectedAudioFile: (file: File | null) => void;
  resetMedia: () => void;
};
export type ContentFormMediaApi = ContentFormMediaState & ContentFormMediaActions;

const EMPTY_MEDIA_STATE: ContentFormMediaState = {
  imagePath: "",
  imagePreviewUrl: "",
  selectedImageFile: null,
  videoPath: "",
  videoPreviewUrl: "",
  selectedVideoFile: null,
  audioPath: "",
  audioPreviewUrl: "",
  selectedAudioFile: null,
  fileTypeError: "",
  isImagePreviewOpen: false,
  previewImageSrc: "",
  isVideoPreviewOpen: false,
  previewVideoSrc: "",
  isAudioPreviewOpen: false,
  previewAudioSrc: "",
};

function clearFileInputValue(ref: React.RefObject<HTMLInputElement | null>): void {
  if (ref.current) {
    ref.current.value = "";
  }
}

/**
 * State + handlers for the image / video / audio pickers used by both
 * CreateContentModal and EditContentModal.
 *
 * Centralises the previously-duplicated state for blob URLs, file selection,
 * preview dialog visibility, and `validateMediaFile` wiring.
 */
export function useContentFormMediaState(options: UseContentFormMediaStateOptions = {}): ContentFormMediaApi {
  const { revokeOnReplace = true } = options;
  const [state, setState] = useState<ContentFormMediaState>(EMPTY_MEDIA_STATE);
  const latestImagePreviewUrlRef = useRef<string>("");
  const latestVideoPreviewUrlRef = useRef<string>("");
  const latestAudioPreviewUrlRef = useRef<string>("");

  useEffect(() => {
    latestImagePreviewUrlRef.current = state.imagePreviewUrl;
  }, [state.imagePreviewUrl]);
  useEffect(() => {
    latestVideoPreviewUrlRef.current = state.videoPreviewUrl;
  }, [state.videoPreviewUrl]);
  useEffect(() => {
    latestAudioPreviewUrlRef.current = state.audioPreviewUrl;
  }, [state.audioPreviewUrl]);

  // Revoke any outstanding blob URLs on unmount
  useEffect(() => {
    return () => {
      if (!revokeOnReplace) return;
      revokeBlobUrl(latestImagePreviewUrlRef.current);
      revokeBlobUrl(latestVideoPreviewUrlRef.current);
      revokeBlobUrl(latestAudioPreviewUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setFileTypeError = useCallback((message: string) => {
    setState((s) => ({ ...s, fileTypeError: message }));
  }, []);

  const selectFile = useCallback(
    (kind: ContentMediaKind, file: File) => {
      const error = validateMediaFile(file, kind);
      if (error) {
        setState((s) => ({ ...s, fileTypeError: error }));
        return error;
      }
      const previewUrl = URL.createObjectURL(file);
      setState((s) => {
        if (revokeOnReplace) {
          if (kind === CONTENT_TYPE.IMAGE) revokeBlobUrl(s.imagePreviewUrl);
          if (kind === CONTENT_TYPE.VIDEO) revokeBlobUrl(s.videoPreviewUrl);
          if (kind === CONTENT_TYPE.AUDIO) revokeBlobUrl(s.audioPreviewUrl);
        }
        if (kind === CONTENT_TYPE.IMAGE) {
          return {
            ...s,
            imagePath: file.name || "image",
            imagePreviewUrl: previewUrl,
            selectedImageFile: file,
            fileTypeError: "",
            isImagePreviewOpen: false,
            previewImageSrc: "",
          };
        }
        if (kind === CONTENT_TYPE.VIDEO) {
          return {
            ...s,
            videoPath: file.name || "video",
            videoPreviewUrl: previewUrl,
            selectedVideoFile: file,
            fileTypeError: "",
            isVideoPreviewOpen: false,
            previewVideoSrc: "",
          };
        }
        return {
          ...s,
          audioPath: file.name || "audio",
          audioPreviewUrl: previewUrl,
          selectedAudioFile: file,
          fileTypeError: "",
          isAudioPreviewOpen: false,
          previewAudioSrc: "",
        };
      });
      return null;
    },
    [revokeOnReplace],
  );

  const clearFileInput = useCallback((ref: React.RefObject<HTMLInputElement>) => {
    clearFileInputValue(ref);
  }, []);

  const clearAllFileInputs = useCallback((...refs: React.RefObject<HTMLInputElement | null>[]) => {
    for (const ref of refs) clearFileInputValue(ref);
  }, []);

  const clearSelectedFiles = useCallback(() => {
    setState((s) => ({ ...s, selectedImageFile: null, selectedVideoFile: null, selectedAudioFile: null }));
  }, []);

  const openImagePreview = useCallback((src: string) => {
    if (!src) return;
    setState((s) => ({ ...s, isImagePreviewOpen: true, previewImageSrc: src }));
  }, []);
  const closeImagePreview = useCallback(() => {
    setState((s) => ({ ...s, isImagePreviewOpen: false, previewImageSrc: "" }));
  }, []);
  const setImagePreviewOpen = useCallback((open: boolean) => {
    setState((s) => ({ ...s, isImagePreviewOpen: open, previewImageSrc: open ? s.previewImageSrc : "" }));
  }, []);
  const openVideoPreview = useCallback((src: string) => {
    if (!src) return;
    setState((s) => ({ ...s, isVideoPreviewOpen: true, previewVideoSrc: src }));
  }, []);
  const closeVideoPreview = useCallback(() => {
    setState((s) => ({ ...s, isVideoPreviewOpen: false, previewVideoSrc: "" }));
  }, []);
  const setVideoPreviewOpen = useCallback((open: boolean) => {
    setState((s) => ({ ...s, isVideoPreviewOpen: open, previewVideoSrc: open ? s.previewVideoSrc : "" }));
  }, []);
  const openAudioPreview = useCallback((src: string) => {
    if (!src) return;
    setState((s) => ({ ...s, isAudioPreviewOpen: true, previewAudioSrc: src }));
  }, []);
  const closeAudioPreview = useCallback(() => {
    setState((s) => ({ ...s, isAudioPreviewOpen: false, previewAudioSrc: "" }));
  }, []);
  const setAudioPreviewOpen = useCallback((open: boolean) => {
    setState((s) => ({ ...s, isAudioPreviewOpen: open, previewAudioSrc: open ? s.previewAudioSrc : "" }));
  }, []);

  const closeAllPreviewDialogs = useCallback(() => {
    closeImagePreview();
    closeVideoPreview();
    closeAudioPreview();
  }, [closeImagePreview, closeVideoPreview, closeAudioPreview]);

  const setImagePreviewUrl = useCallback((url: string) => {
    setState((s) => ({ ...s, imagePreviewUrl: url }));
  }, []);
  const setVideoPreviewUrl = useCallback((url: string) => {
    setState((s) => ({ ...s, videoPreviewUrl: url }));
  }, []);
  const setAudioPreviewUrl = useCallback((url: string) => {
    setState((s) => ({ ...s, audioPreviewUrl: url }));
  }, []);

  const setImagePath = useCallback((path: string) => {
    setState((s) => ({ ...s, imagePath: path, imagePreviewUrl: path, selectedImageFile: null }));
  }, []);
  const setVideoPath = useCallback((path: string) => {
    setState((s) => ({ ...s, videoPath: path, videoPreviewUrl: path, selectedVideoFile: null }));
  }, []);
  const setAudioPath = useCallback((path: string) => {
    setState((s) => ({ ...s, audioPath: path, audioPreviewUrl: path, selectedAudioFile: null }));
  }, []);

  const setSelectedImageFile = useCallback((file: File | null) => {
    setState((s) => ({ ...s, selectedImageFile: file }));
  }, []);
  const setSelectedVideoFile = useCallback((file: File | null) => {
    setState((s) => ({ ...s, selectedVideoFile: file }));
  }, []);
  const setSelectedAudioFile = useCallback((file: File | null) => {
    setState((s) => ({ ...s, selectedAudioFile: file }));
  }, []);

  const resetMedia = useCallback(() => {
    if (revokeOnReplace) {
      revokeBlobUrl(state.imagePreviewUrl);
      revokeBlobUrl(state.videoPreviewUrl);
      revokeBlobUrl(state.audioPreviewUrl);
    }
    setState(EMPTY_MEDIA_STATE);
  }, [revokeOnReplace, state.imagePreviewUrl, state.videoPreviewUrl, state.audioPreviewUrl]);

  return {
    ...state,
    selectFile,
    clearFileInput,
    clearAllFileInputs,
    clearSelectedFiles,
    closeAllPreviewDialogs,
    setFileTypeError,
    openImagePreview,
    closeImagePreview,
    setImagePreviewOpen,
    openVideoPreview,
    closeVideoPreview,
    setVideoPreviewOpen,
    openAudioPreview,
    closeAudioPreview,
    setAudioPreviewOpen,
    setImagePreviewUrl,
    setVideoPreviewUrl,
    setAudioPreviewUrl,
    setImagePath,
    setVideoPath,
    setAudioPath,
    setSelectedImageFile,
    setSelectedVideoFile,
    setSelectedAudioFile,
    resetMedia,
  };
}
