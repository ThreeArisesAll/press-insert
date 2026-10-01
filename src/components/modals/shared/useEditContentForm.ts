import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNotificationStore } from "../../../store";
import { buildContentInputBase, persistMediaFiles } from "./contentInputBuilder";
import { captureAndSaveUrlThumbnail, checkFileExists, savePageThumbnailFromPath, editContent } from "../../../api";
import { formatTagsInput } from "../../../utils/tags";
import { isValidHttpUrl } from "../../../utils/urlValidation";
import { errorMessage } from "../../../utils/errors";
import { useI18n } from "../../../i18n";
import { MAX_TAG_LENGTH } from "../../../constants/limits";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { playSound } from "../../../utils/sound";
import type { Content, ContentId } from "../../../types";
import type { useContentForm } from "./useContentForm";

type EditFormState = {
  textContent: string;
  noteText: string;
  tagsInput: string;
  filePath: string;
  urlValue: string;
  thumbnailPath: string;
  rapidAlias: string;
};

export type UpdateContentInput = {
  id: ContentId;
  text_value: string | null;
  file_path: string | null;
  note_text: string | null;
  url_value: string | null;
  thumbnail_path: string | null;
};

const EMPTY_FORM_STATE: EditFormState = {
  textContent: "",
  noteText: "",
  tagsInput: "",
  filePath: "",
  urlValue: "",
  thumbnailPath: "",
  rapidAlias: "",
};

export function buildFormState(content: Content): EditFormState {
  const baseState: EditFormState = {
    ...EMPTY_FORM_STATE,
    noteText: content.note_text || "",
    tagsInput: formatTagsInput(content.tags),
    rapidAlias: content.rapid_alias || "",
  };

  switch (content.content_type) {
    case CONTENT_TYPE.TEXT:
      return { ...baseState, textContent: content.text_value || "" };
    case CONTENT_TYPE.FILE:
      return { ...baseState, filePath: content.file_path || "" };
    case CONTENT_TYPE.URL:
      return { ...baseState, urlValue: content.url_value || "", thumbnailPath: content.thumbnail_path || "" };
    default:
      return baseState;
  }
}

export function buildUpdateInput(
  content: Content,
  contentId: ContentId,
  textContent: string,
  noteText: string,
  persistedPaths: { filePath: string },
  urlFields?: { urlValue: string; thumbnailPath: string },
): UpdateContentInput {
  const base = buildContentInputBase(
    content.content_type,
    textContent,
    noteText,
    persistedPaths,
    urlFields ? { urlValue: urlFields.urlValue || null, thumbnailPath: urlFields.thumbnailPath || null } : undefined,
  );
  return { id: contentId, ...base };
}

export type UseEditContentFormConfig = {
  contentForm: ReturnType<typeof useContentForm>;
  editingContent: Content | undefined;
  editingContentId: ContentId | null;
  closeEditContentModal: () => void;
  updateContent: (id: ContentId, updates: Partial<Content>) => void;
  markSuccess: () => void;
};

export type UseEditContentFormReturn = {
  thumbnailPath: string;
  setThumbnailPath: React.Dispatch<React.SetStateAction<string>>;
  isFetchingThumbnail: boolean;
  thumbnailError: string;
  hasChanges: boolean;
  handleThumbnailSelect: () => Promise<void>;
  handleFetchThumbnail: () => Promise<void>;
  handleSave: () => Promise<void>;
  handleClose: () => void;
};

export function useEditContentForm(config: UseEditContentFormConfig): UseEditContentFormReturn {
  const { contentForm, editingContent, editingContentId, closeEditContentModal, updateContent, markSuccess } = config;
  const { t } = useI18n();

  const [thumbnailPath, setThumbnailPath] = useState<string>("");
  const [isFetchingThumbnail, setIsFetchingThumbnail] = useState(false);
  const [thumbnailError, setThumbnailError] = useState<string>("");
  const thumbnailOpTokenRef = useRef(0);

  const {
    textContent,
    noteText,
    tagsInput,
    urlValue,
    rapidAlias,
    media,
    validate,
    resetForm: resetFormBase,
  } = contentForm;

  const {
    filePath,
    selectedFile,
    tauriFilePath,
    clearSelectedFile,
    closePreview,
    setFileTypeError,
    setFilePreviewUrl,
    setFilePath: setFilePathFromHook,
  } = media;

  const hasChanges = useMemo(() => {
    if (!editingContent) return false;

    if (tagsInput !== formatTagsInput(editingContent.tags)) return true;

    if (noteText !== (editingContent.note_text || "")) return true;

    if (rapidAlias !== (editingContent.rapid_alias || "")) return true;

    switch (editingContent.content_type) {
      case CONTENT_TYPE.TEXT:
        if (textContent !== (editingContent.text_value || "")) return true;
        break;
      case CONTENT_TYPE.FILE:
        if (filePath !== (editingContent.file_path || "")) return true;
        break;
      case CONTENT_TYPE.URL:
        if (urlValue !== (editingContent.url_value || "")) return true;
        if (thumbnailPath !== (editingContent.thumbnail_path || "")) return true;
        break;
    }

    return false;
  }, [editingContent, tagsInput, noteText, textContent, filePath, urlValue, thumbnailPath, rapidAlias]);

  const applyFormState = useCallback(
    (state: EditFormState): void => {
      contentForm.setTextContent(state.textContent);
      contentForm.setNoteText(state.noteText);
      contentForm.setTagsInput(state.tagsInput);
      setFilePathFromHook(state.filePath);
      contentForm.setUrlValue(state.urlValue);
      contentForm.setRapidAlias(state.rapidAlias);
      setThumbnailPath(state.thumbnailPath);
      setThumbnailError("");
    },
    [
      contentForm.setTextContent,
      contentForm.setNoteText,
      contentForm.setTagsInput,
      contentForm.setUrlValue,
      contentForm.setRapidAlias,
      setFilePathFromHook,
    ],
  );

  useEffect(() => {
    if (!editingContent) {
      return;
    }

    applyFormState(buildFormState(editingContent));
    clearSelectedFile();
    closePreview();

    // ponytail: lost-file guard. Clear the preview URL (keep filePath so save
    // semantics / hasChanges are unaffected) when the backing file is gone, so
    // the edit modal shows the upload area instead of a broken preview.
    // image/video self-correct via <img>/<video> onError; audio/generic have no
    // media element to fire it, so probe uniformly via the existing command.
    if (editingContent.content_type === CONTENT_TYPE.FILE && editingContent.file_path) {
      let cancelled = false;
      checkFileExists(editingContent.file_path)
        .then((exists) => {
          if (!cancelled && !exists) setFilePreviewUrl("");
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
  }, [editingContent, applyFormState, clearSelectedFile, closePreview, setFilePreviewUrl]);

  const resetForm = useCallback(() => {
    resetFormBase();
    setThumbnailPath("");
    setFileTypeError("");
  }, [resetFormBase, setFileTypeError]);

  const handleClose = useCallback(() => {
    thumbnailOpTokenRef.current += 1;
    resetForm();
    closeEditContentModal();
  }, [resetForm, closeEditContentModal]);

  useEffect(() => {
    return () => {
      thumbnailOpTokenRef.current += 1;
    };
  }, [editingContentId]);

  const handleThumbnailSelect = useCallback(async () => {
    const token = ++thumbnailOpTokenRef.current;
    setIsFetchingThumbnail(false);
    setThumbnailError("");
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      if (token !== thumbnailOpTokenRef.current) return;
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }],
      });
      if (token !== thumbnailOpTokenRef.current || typeof selected !== "string") return;
      const savedPath = await savePageThumbnailFromPath(selected);
      if (token !== thumbnailOpTokenRef.current) return;
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      if (token !== thumbnailOpTokenRef.current) return;
      const message = errorMessage(error);
      console.error("Failed to upload thumbnail:", message);
      setThumbnailError(`${t("editContent.thumbnailFetchError")}: ${message}`);
    }
  }, [t]);

  const handleSave = useCallback(async () => {
    if (editingContentId === null || !editingContent) {
      return;
    }

    const { parsedTags, isValid } = validate();
    if (!isValid) {
      return;
    }

    try {
      const persistedPaths = await persistMediaFiles({
        contentType: editingContent.content_type,
        mode: "edit",
        existingPaths: { filePath },
        tauriFilePath,
      });

      if (!persistedPaths) return;

      const updateInput = buildUpdateInput(
        editingContent,
        editingContentId,
        textContent,
        noteText,
        { filePath: persistedPaths.filePath ?? "" },
        { urlValue, thumbnailPath },
      );

      const result = await editContent({ ...updateInput, tags: parsedTags, rapid_alias: rapidAlias.trim() || null });
      if (result.truncated_tags.length > 0) {
        useNotificationStore
          .getState()
          .enqueue({
            message: `Some tags were truncated due to exceeding ${MAX_TAG_LENGTH} characters: ${result.truncated_tags.join(", ")}`,
            type: "info",
          });
      }
      updateContent(editingContentId, result.content);
      thumbnailOpTokenRef.current += 1;
      playSound("/sounds/success-3.mp3");
      markSuccess();
      resetForm();
      closeEditContentModal();
    } catch (error) {
      console.error("Failed to update content:", error);
      useNotificationStore.getState().enqueue({ message: errorMessage(error), type: "error" });
    }
  }, [
    editingContentId,
    editingContent,
    textContent,
    filePath,
    selectedFile,
    tauriFilePath,
    noteText,
    urlValue,
    rapidAlias,
    thumbnailPath,
    updateContent,
    resetForm,
    closeEditContentModal,
    validate,
    markSuccess,
  ]);

  const isUrlValid = isValidHttpUrl(urlValue);

  const handleFetchThumbnail = useCallback(async () => {
    if (!editingContentId || !isUrlValid) {
      return;
    }

    setIsFetchingThumbnail(true);
    const token = ++thumbnailOpTokenRef.current;
    setThumbnailError("");

    try {
      const savedPath = await captureAndSaveUrlThumbnail(urlValue);
      if (token !== thumbnailOpTokenRef.current) return;
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      if (token !== thumbnailOpTokenRef.current) return;
      const message = errorMessage(error);
      console.error("Failed to fetch page thumbnail:", message);
      setThumbnailError(`${t("editContent.thumbnailFetchError")}: ${message}`);
    } finally {
      if (token === thumbnailOpTokenRef.current) {
        setIsFetchingThumbnail(false);
      }
    }
  }, [editingContentId, isUrlValid, urlValue, t]);

  return {
    thumbnailPath,
    setThumbnailPath,
    isFetchingThumbnail,
    thumbnailError,
    hasChanges,
    handleThumbnailSelect,
    handleFetchThumbnail,
    handleSave,
    handleClose,
  };
}
