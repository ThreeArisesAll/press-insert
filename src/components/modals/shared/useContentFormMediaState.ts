import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { revokeBlobUrl } from "../../../utils/contentImage";

type UseContentFormMediaStateOptions = {
  /** Whether to call `URL.revokeObjectURL` for blob URLs that get replaced. Defaults to true. */
  revokeOnReplace?: boolean;
};

export type ContentFormMediaState = {
  // Unified file state
  filePath: string;
  filePreviewUrl: string;
  selectedFile: File | null;
  // Tauri desktop: real filesystem path from dialog (enables reference strategy)
  tauriFilePath: string;
  // File-level validation
  fileTypeError: string;
  // Preview dialog
  isPreviewOpen: boolean;
  previewSrc: string;
  /** Real filesystem path for "open in system" — differs from previewSrc
   *  which may be a blob: or asset: URL. */
  previewFilePath: string;
};

export type ContentFormMediaActions = {
  /**
   * Validates and stores the selected file. Returns a localised error
   * message when validation fails, or `null` on success. On failure the
   * file is NOT stored and `fileTypeError` is set.
   */
  selectFile: (file: File) => string | null;
  /**
   * Store a file selected via Tauri's native dialog. Uses the filesystem
   * path directly (reference strategy) and creates a preview URL via
   * `convertFileSrc`. No File object is stored since the dialog only
   * returns a path.
   */
  selectFileFromPath: (filePath: string, fileName: string) => void;
  clearFileInput: (ref: React.RefObject<HTMLInputElement | null>) => void;
  clearSelectedFile: () => void;
  clearAllFileInputs: (...refs: React.RefObject<HTMLInputElement | null>[]) => void;
  closeAllPreviewDialogs: () => void;
  setFileTypeError: (message: string) => void;
  openPreview: (src: string, systemFilePath?: string) => void;
  closePreview: () => void;
  setPreviewOpen: (open: boolean) => void;
  setFilePreviewUrl: (url: string) => void;
  setFilePath: (path: string) => void;
  setSelectedFile: (file: File | null) => void;
  resetMedia: () => void;
};
export type ContentFormMediaApi = ContentFormMediaState & ContentFormMediaActions;

const EMPTY_MEDIA_STATE: ContentFormMediaState = {
  filePath: "",
  filePreviewUrl: "",
  selectedFile: null,
  tauriFilePath: "",
  fileTypeError: "",
  isPreviewOpen: false,
  previewSrc: "",
  previewFilePath: "",
};

function clearFileInputValue(ref: React.RefObject<HTMLInputElement | null>): void {
  if (ref.current) {
    ref.current.value = "";
  }
}

/**
 * State + handlers for the file picker used by both
 * CreateContentModal and EditContentModal.
 *
 * Centralises state for blob URLs, file selection,
 * preview dialog visibility, and validation.
 */
export function useContentFormMediaState(options: UseContentFormMediaStateOptions = {}): ContentFormMediaApi {
  const { revokeOnReplace = true } = options;
  const [state, setState] = useState<ContentFormMediaState>(EMPTY_MEDIA_STATE);
  const latestFilePreviewUrlRef = useRef<string>("");

  useEffect(() => {
    latestFilePreviewUrlRef.current = state.filePreviewUrl;
  }, [state.filePreviewUrl]);

  // Revoke any outstanding blob URLs on unmount
  useEffect(() => {
    return () => {
      if (!revokeOnReplace) return;
      revokeBlobUrl(latestFilePreviewUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setFileTypeError = useCallback((message: string) => {
    setState((s) => ({ ...s, fileTypeError: message }));
  }, []);

  const selectFile = useCallback(
    (file: File) => {
      const previewUrl = URL.createObjectURL(file);
      setState((s) => {
        if (revokeOnReplace) {
          revokeBlobUrl(s.filePreviewUrl);
        }
        return {
          ...s,
          filePath: file.name || "file",
          filePreviewUrl: previewUrl,
          selectedFile: file,
          tauriFilePath: "",
          fileTypeError: "",
          isPreviewOpen: false,
          previewSrc: "",
        };
      });
      return null;
    },
    [revokeOnReplace],
  );

  const selectFileFromPath = useCallback(
    (filePath: string, fileName: string) => {
      // Use the custom `pi-media://` scheme (handled by media_protocol.rs)
      // so files picked from anywhere on disk preview without tripping the
      // asset protocol's `$APPDATA/**` scope check.
      const previewUrl = convertFileSrc(filePath, "pi-media");
      setState((s) => {
        if (revokeOnReplace) {
          revokeBlobUrl(s.filePreviewUrl);
        }
        return {
          ...s,
          filePath,
          filePreviewUrl: previewUrl,
          selectedFile: null,
          tauriFilePath: filePath,
          fileTypeError: "",
          isPreviewOpen: false,
          previewSrc: "",
        };
      });
    },
    [revokeOnReplace],
  );

  const clearFileInput = useCallback((ref: React.RefObject<HTMLInputElement>) => {
    clearFileInputValue(ref);
  }, []);

  const clearAllFileInputs = useCallback((...refs: React.RefObject<HTMLInputElement | null>[]) => {
    for (const ref of refs) clearFileInputValue(ref);
  }, []);

  const clearSelectedFile = useCallback(() => {
    setState((s) => ({ ...s, selectedFile: null }));
  }, []);

  const openPreview = useCallback((src: string, systemFilePath?: string) => {
    if (!src) return;
    setState((s) => ({ ...s, isPreviewOpen: true, previewSrc: src, previewFilePath: systemFilePath ?? "" }));
  }, []);
  const closePreview = useCallback(() => {
    setState((s) => ({ ...s, isPreviewOpen: false, previewSrc: "", previewFilePath: "" }));
  }, []);
  const setPreviewOpen = useCallback((open: boolean) => {
    setState((s) => ({
      ...s,
      isPreviewOpen: open,
      previewSrc: open ? s.previewSrc : "",
      previewFilePath: open ? s.previewFilePath : "",
    }));
  }, []);

  const setFilePreviewUrl = useCallback((url: string) => {
    setState((s) => ({ ...s, filePreviewUrl: url }));
  }, []);

  const setFilePath = useCallback((path: string) => {
    setState((s) => ({ ...s, filePath: path, filePreviewUrl: path, selectedFile: null }));
  }, []);

  const setSelectedFile = useCallback((file: File | null) => {
    setState((s) => ({ ...s, selectedFile: file }));
  }, []);

  const resetMedia = useCallback(() => {
    if (revokeOnReplace) {
      revokeBlobUrl(state.filePreviewUrl);
    }
    setState(EMPTY_MEDIA_STATE);
  }, [revokeOnReplace, state.filePreviewUrl]);

  const closeAllPreviewDialogs = useCallback(() => {
    closePreview();
  }, [closePreview]);

  return {
    ...state,
    selectFile,
    selectFileFromPath,
    clearFileInput,
    clearAllFileInputs,
    clearSelectedFile,
    closeAllPreviewDialogs,
    setFileTypeError,
    openPreview,
    closePreview,
    setPreviewOpen,
    setFilePreviewUrl,
    setFilePath,
    setSelectedFile,
    resetMedia,
  };
}
