import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNotificationStore } from "../../../store";
import { buildContentInputBase, persistMediaFiles } from "./contentInputBuilder";
import {
  setContentTags,
  savePageThumbnailFromPath,
  updateContentThumbnail,
  updateContentRapidAlias,
} from "../../../api";
import { formatTagsInput } from "../../../utils/tags";
import { isValidPublicHttpUrl } from "../../../utils/urlValidation";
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
      invoke<boolean>("check_file_exists", { input: { file_path: editingContent.file_path } })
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
    resetForm();
    closeEditContentModal();
  }, [resetForm, closeEditContentModal]);

  const handleThumbnailSelect = useCallback(async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"] }],
    });
    const filePath = typeof selected === "string" ? selected : null;
    if (!filePath) {
      return;
    }

    thumbnailOpTokenRef.current += 1;
    setIsFetchingThumbnail(false);
    setThumbnailError("");
    try {
      const savedPath = await savePageThumbnailFromPath(filePath);
      if (editingContentId) {
        await updateContentThumbnail(editingContentId, savedPath);
      }
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Failed to upload thumbnail:", message);
      setThumbnailError(`${t("editContent.thumbnailFetchError")}: ${message}`);
    }
  }, [editingContentId, t]);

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

      let updated: Content;
      try {
        updated = await invoke<Content>("update_content", { input: updateInput });
      } catch (error) {
        console.error("Failed to update content:", error);
        return;
      }

      let updatedWithTags = updated;
      try {
        const result = await setContentTags(editingContentId, parsedTags);
        updatedWithTags = result.content;
        if (result.truncated_tags.length > 0) {
          useNotificationStore
            .getState()
            .enqueue({
              message: `Some tags were truncated due to exceeding ${MAX_TAG_LENGTH} characters: ${result.truncated_tags.join(", ")}`,
              type: "info",
            });
        }
      } catch (error) {
        console.error("Failed to save content tags after update:", error);
        updatedWithTags = { ...updated, tags: editingContent.tags ?? [] };
      }

      // Save Rapid Alias if changed
      let updatedWithAlias = updatedWithTags;
      const newAlias = rapidAlias.trim() || null;
      if (newAlias !== (editingContent.rapid_alias || null)) {
        try {
          updatedWithAlias = await updateContentRapidAlias(editingContentId, newAlias);
        } catch (error) {
          console.error("Failed to update Rapid Alias:", error);
          const message = error instanceof Error ? error.message : String(error);
          useNotificationStore.getState().enqueue({ message, type: "error" });
          return;
        }
      }

      const updates = {
        text_value: updatedWithAlias.text_value,
        file_path: updatedWithAlias.file_path,
        note_text: updatedWithAlias.note_text,
        url_value: updatedWithAlias.url_value,
        thumbnail_path: updatedWithAlias.thumbnail_path,
        tags: updatedWithAlias.tags,
        rapid_id: updatedWithAlias.rapid_id,
        rapid_alias: updatedWithAlias.rapid_alias,
        updated_at: updatedWithAlias.updated_at,
      };

      updateContent(editingContentId, updates);
      playSound("/sounds/success-3.mp3");
      markSuccess();
      resetForm();
      closeEditContentModal();
    } catch (error) {
      console.error("Failed to update content:", error);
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

  const isUrlValid = isValidPublicHttpUrl(urlValue);

  const handleFetchThumbnail = useCallback(async () => {
    if (!editingContentId || !isUrlValid) {
      return;
    }

    setIsFetchingThumbnail(true);
    const token = ++thumbnailOpTokenRef.current;
    setThumbnailError("");

    try {
      const savedPath = await invoke<string>("capture_and_save_url_thumbnail", { input: { url: urlValue } });
      if (token !== thumbnailOpTokenRef.current) return;
      await updateContentThumbnail(editingContentId, savedPath);
      if (token !== thumbnailOpTokenRef.current) return;
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      if (token !== thumbnailOpTokenRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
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
