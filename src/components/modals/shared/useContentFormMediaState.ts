import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { revokeBlobUrl } from "../../../utils/contentFile";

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
  selectFile: (file: File) => void;
  selectFileFromPath: (filePath: string) => void;
  clearSelectedFile: () => void;
  clearAllFileInputs: (...refs: React.RefObject<HTMLInputElement | null>[]) => void;
  setFileTypeError: (message: string) => void;
  openPreview: (src: string, systemFilePath?: string) => void;
  closePreview: () => void;
  setFilePreviewUrl: (url: string) => void;
  setFilePath: (path: string) => void;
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

export function useContentFormMediaState(): ContentFormMediaApi {
  const [state, setState] = useState<ContentFormMediaState>(EMPTY_MEDIA_STATE);
  const latestFilePreviewUrlRef = useRef<string>("");

  useEffect(() => {
    latestFilePreviewUrlRef.current = state.filePreviewUrl;
  }, [state.filePreviewUrl]);

  useEffect(() => {
    return () => {
      revokeBlobUrl(latestFilePreviewUrlRef.current);
    };
  }, []);

  const setFileTypeError = useCallback((message: string) => {
    setState((s) => ({ ...s, fileTypeError: message }));
  }, []);

  const selectFile = useCallback((file: File) => {
    const previewUrl = URL.createObjectURL(file);
    setState((s) => {
      revokeBlobUrl(s.filePreviewUrl);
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
  }, []);

  const selectFileFromPath = useCallback((filePath: string) => {
    const previewUrl = convertFileSrc(filePath, "pi-media");
    setState((s) => {
      revokeBlobUrl(s.filePreviewUrl);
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
  }, []);

  const clearAllFileInputs = useCallback((...refs: React.RefObject<HTMLInputElement | null>[]) => {
    for (const ref of refs) if (ref.current) ref.current.value = "";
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
  const setFilePreviewUrl = useCallback((url: string) => {
    setState((s) => ({ ...s, filePreviewUrl: url }));
  }, []);

  const setFilePath = useCallback((path: string) => {
    setState((s) => ({ ...s, filePath: path, filePreviewUrl: path, selectedFile: null }));
  }, []);

  const resetMedia = useCallback(() => {
    revokeBlobUrl(latestFilePreviewUrlRef.current);
    setState(EMPTY_MEDIA_STATE);
  }, []);

  return {
    ...state,
    selectFile,
    selectFileFromPath,
    clearAllFileInputs,
    clearSelectedFile,
    setFileTypeError,
    openPreview,
    closePreview,
    setFilePreviewUrl,
    setFilePath,
    resetMedia,
  };
}
