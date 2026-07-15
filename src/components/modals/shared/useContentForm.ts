import { useCallback, useEffect, useRef, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { useContentFormMediaState } from "./useContentFormMediaState";
import type { Content } from "../../../types";
import { parseTagsInput } from "../../../utils/tags";
import { isValidPublicHttpUrl } from "../../../utils/urlValidation";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";
import { validateRapidAlias } from "../../../utils/rapidAliasValidation";

type ContentType = Content["content_type"];

export function useContentForm(config: { mode: "create" | "edit"; contentType: ContentType }) {
  const { mode, contentType } = config;

  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [urlValue, setUrlValue] = useState("");
  const [rapidAlias, setRapidAlias] = useState("");
  const [showTagTruncationWarning, setShowTagTruncationWarning] = useState(false);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = useState(false);
  const [showNoteTruncationWarning, setShowNoteTruncationWarning] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const media = useContentFormMediaState();

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      media.selectFile(file);
      e.target.value = "";
    },
    [media.selectFile],
  );

  const handleDesktopFilePicker = useCallback(async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({ multiple: false, directory: false });
      if (selected && typeof selected === "string") {
        media.selectFileFromPath(selected);
      }
    } catch {
      fileInputRef.current?.click();
    }
  }, [media.selectFileFromPath, fileInputRef]);

  // Progressive truncation warnings: text truncation takes priority over note
  // truncation. When text is truncated, the note warning is suppressed so the
  // user sees only the first relevant failure (matching validate() early-return).
  useEffect(() => {
    const isTextTruncated = contentType === CONTENT_TYPE.TEXT && textContent.length > MAX_TEXT_LENGTH;
    setShowTextTruncationWarning(isTextTruncated);
    setShowNoteTruncationWarning(!isTextTruncated && noteText.length > MAX_TEXT_LENGTH);
  }, [contentType, textContent, noteText]);

  const validate = useCallback((): { parsedTags: string[]; isValid: boolean } => {
    const { tags: parsedTags, hasInvalidTag } = parseTagsInput(tagsInput);

    if (contentType === CONTENT_TYPE.TEXT && textContent.length > MAX_TEXT_LENGTH) {
      return { parsedTags, isValid: false };
    }

    if (noteText.length > MAX_TEXT_LENGTH) {
      return { parsedTags, isValid: false };
    }

    if (hasInvalidTag) {
      setShowTagTruncationWarning(true);
      return { parsedTags, isValid: false };
    }

    return { parsedTags, isValid: validateRapidAlias(rapidAlias).isValid };
  }, [contentType, textContent, noteText, tagsInput, rapidAlias]);

  const isSubmitDisabled = (() => {
    switch (contentType) {
      case CONTENT_TYPE.TEXT:
        return !textContent.trim();
      case CONTENT_TYPE.FILE:
        // ponytail: file content requires a real filesystem path (Tauri dialog only)
        return mode === "create" ? !media.tauriFilePath : !media.filePath;
      case CONTENT_TYPE.URL:
        return !isValidPublicHttpUrl(urlValue);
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
    setRapidAlias("");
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
    rapidAlias,
    setRapidAlias,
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
