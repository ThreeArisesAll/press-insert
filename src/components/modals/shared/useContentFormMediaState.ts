import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { revokeBlobUrl } from "../../../utils/contentImage";

type UseContentFormMediaStateOptions = { revokeOnReplace?: boolean };

export type ContentFormMediaState = {
  filePath: string;
  filePreviewUrl: string;
  selectedFile: File | null;
  tauriFilePath: string;
  fileTypeError: string;
  isPreviewOpen: boolean;
  previewSrc: string;
  previewFilePath: string;
};

export type ContentFormMediaActions = {
  selectFile: (file: File) => string | null;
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

export function useContentFormMediaState(options: UseContentFormMediaStateOptions = {}): ContentFormMediaApi {
  const { revokeOnReplace = true } = options;
  const [state, setState] = useState<ContentFormMediaState>(EMPTY_MEDIA_STATE);
  const latestFilePreviewUrlRef = useRef<string>("");

  useEffect(() => {
    latestFilePreviewUrlRef.current = state.filePreviewUrl;
  }, [state.filePreviewUrl]);

  useEffect(() => {
    return () => {
      if (!revokeOnReplace) return;
      revokeBlobUrl(latestFilePreviewUrlRef.current);
    };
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
