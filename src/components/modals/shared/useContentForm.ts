import { useCallback, useRef, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { isTauriEnvironment } from "../../../utils/tauriEnvironment";
import { useContentFormMediaState } from "./useContentFormMediaState";
import type { Content } from "../../../types";
import { parseTagsInput } from "../../../utils/tags";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT } from "../../../constants/limits";

type ContentType = Content["content_type"];

export type UseContentFormConfig = { mode: "create" | "edit"; contentType: ContentType };

export type UseContentFormReturn = {
  textContent: string;
  setTextContent: React.Dispatch<React.SetStateAction<string>>;
  noteText: string;
  setNoteText: React.Dispatch<React.SetStateAction<string>>;
  tagsInput: string;
  setTagsInput: React.Dispatch<React.SetStateAction<string>>;
  urlValue: string;
  setUrlValue: React.Dispatch<React.SetStateAction<string>>;

  showTagTruncationWarning: boolean;
  showTextTruncationWarning: boolean;
  showNoteTruncationWarning: boolean;

  fileInputRef: React.RefObject<HTMLInputElement | null>;

  media: ReturnType<typeof useContentFormMediaState>;

  handleFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleDesktopFilePicker: () => void;

  validate: () => { parsedTags: string[]; isValid: boolean };
  isSubmitDisabled: boolean;
  resetForm: () => void;
};

export function useContentForm(config: UseContentFormConfig): UseContentFormReturn {
  const { mode, contentType } = config;

  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [urlValue, setUrlValue] = useState("");
  const [showTagTruncationWarning, setShowTagTruncationWarning] = useState(false);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = useState(false);
  const [showNoteTruncationWarning, setShowNoteTruncationWarning] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const media = useContentFormMediaState();

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const error = media.selectFile(file);
      if (error) {
        e.target.value = "";
      }
    },
    [media.selectFile],
  );

  const handleDesktopFilePicker = useCallback(async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({ multiple: false, directory: false });
      if (selected && typeof selected === "string") {
        const fileName = selected.split("/").pop() || selected.split("\\").pop() || "file";
        media.selectFileFromPath(selected, fileName);
      }
    } catch {
      // Fallback to browser file input if dialog fails
      fileInputRef.current?.click();
    }
  }, [media.selectFileFromPath, fileInputRef]);

  const validate = useCallback((): { parsedTags: string[]; isValid: boolean } => {
    const { tags: parsedTags, hasInvalidTag } = parseTagsInput(tagsInput);

    if (contentType === CONTENT_TYPE.TEXT && textContent.length > MAX_TEXT_LENGTH) {
      setShowTextTruncationWarning(true);
      return { parsedTags, isValid: false };
    }

    if (noteText.length > MAX_TEXT_LENGTH) {
      setShowNoteTruncationWarning(true);
      return { parsedTags, isValid: false };
    }

    if (hasInvalidTag || parsedTags.length > MAX_TAGS_PER_CONTENT) {
      setShowTagTruncationWarning(true);
      return { parsedTags, isValid: false };
    }

    return { parsedTags, isValid: true };
  }, [contentType, textContent, noteText, tagsInput]);

  const isSubmitDisabled = (() => {
    switch (contentType) {
      case CONTENT_TYPE.TEXT:
        return !textContent.trim();
      case CONTENT_TYPE.FILE:
        return mode === "create" ? !media.selectedFile && !media.filePath : !media.filePath;
      case CONTENT_TYPE.URL: {
        if (mode === "create") {
          const trimmedUrl = urlValue.trim();
          try {
            const parsed = new URL(trimmedUrl);
            return parsed.protocol !== "http:" && parsed.protocol !== "https:";
          } catch {
            return true;
          }
        }
        return !urlValue.trim();
      }
      default:
        return true;
    }
  })();

  const resetForm = useCallback(() => {
    media.resetMedia();
    setTextContent("");
    setNoteText("");
    setTagsInput("");
    setUrlValue("");
    setShowTagTruncationWarning(false);
    setShowTextTruncationWarning(false);
    setShowNoteTruncationWarning(false);
    if (mode === "create") {
      media.clearAllFileInputs(fileInputRef);
    }
  }, [media.resetMedia, media.clearAllFileInputs, mode]);

  return {
    textContent,
    setTextContent,
    noteText,
    setNoteText,
    tagsInput,
    setTagsInput,
    urlValue,
    setUrlValue,
    showTagTruncationWarning,
    showTextTruncationWarning,
    showNoteTruncationWarning,
    fileInputRef,
    media,
    handleFileSelect,
    handleDesktopFilePicker,
    validate,
    isSubmitDisabled,
    resetForm,
  };
}
