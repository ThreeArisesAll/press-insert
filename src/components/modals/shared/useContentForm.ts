import { useCallback, useMemo, useRef, useState } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { useContentFormMediaState } from "./useContentFormMediaState";
import type { Content } from "../../../types";
import { parseTagsInput } from "../../../utils/tags";
import { isValidPublicHttpUrl } from "../../../utils/urlValidation";
import { MAX_TEXT_LENGTH, MAX_NOTE_LENGTH } from "../../../constants/limits";
import { validateRapidAlias } from "../../../utils/rapidAliasValidation";

type ContentType = Content["content_type"];

export function useContentForm(config: { mode: "create" | "edit"; contentType: ContentType }) {
  const { mode, contentType } = config;

  const [textContent, setTextContent] = useState("");
  const [noteText, setNoteText] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [urlValue, setUrlValue] = useState("");
  const [rapidAlias, setRapidAlias] = useState("");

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

  // Derived validation state — memoized so typing in one field doesn't
  // recompute validation for unrelated fields.
  const parsedTagsResult = useMemo(() => parseTagsInput(tagsInput), [tagsInput]);
  const rapidAliasResult = useMemo(() => validateRapidAlias(rapidAlias), [rapidAlias]);

  const showTextTruncationWarning = contentType === CONTENT_TYPE.TEXT && textContent.length > MAX_TEXT_LENGTH;
  const showNoteTruncationWarning = !showTextTruncationWarning && noteText.length > MAX_NOTE_LENGTH;
  const showTagTruncationWarning = parsedTagsResult.hasInvalidTag;

  const isLimitExceeded =
    showTextTruncationWarning || showNoteTruncationWarning || showTagTruncationWarning || !rapidAliasResult.isValid;

  const validate = useCallback((): { parsedTags: string[]; isValid: boolean } => {
    return { parsedTags: parsedTagsResult.tags, isValid: !isLimitExceeded };
  }, [parsedTagsResult, isLimitExceeded]);

  // Memoize O(n) checks so they only recompute when their input changes.
  const isTextContentEmpty = useMemo(() => !textContent.trim(), [textContent]);
  const isUrlInvalid = useMemo(() => !isValidPublicHttpUrl(urlValue), [urlValue]);

  const isSubmitDisabled =
    isLimitExceeded ||
    (contentType === CONTENT_TYPE.TEXT ? isTextContentEmpty
    : contentType === CONTENT_TYPE.FILE ?
      mode === "create" ?
        !media.tauriFilePath
      : !media.filePath
    : contentType === CONTENT_TYPE.URL ? isUrlInvalid
    : true);

  const resetForm = useCallback(() => {
    media.resetMedia();
    setTextContent("");
    setNoteText("");
    setTagsInput("");
    setUrlValue("");
    setRapidAlias("");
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
