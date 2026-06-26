import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { safeInvoke } from "../../../utils/safeInvoke";
import { useNotificationStore } from "../../../store";
import { buildContentInputBase, persistMediaFiles } from "./contentInputBuilder";
import { captureAndSavePageThumbnail } from "./captureAndSavePageThumbnail";
import { getContentRapidId } from "../../../utils/contentRapidId";
import { isTauriEnvironment } from "../../../utils/tauriEnvironment";
import { setContentTags, savePageThumbnail, updateContentThumbnail } from "../../../api";
import { formatTagsInput } from "../../../utils/tags";
import { useI18n } from "../../../i18n";
import { MAX_TAG_LENGTH } from "../../../constants/limits";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { playSound } from "../../../utils/sound";
import type { Content, ContentId } from "../../../types";
import type { UseContentFormReturn } from "./useContentForm";

type EditFormState = {
  textContent: string;
  noteText: string;
  tagsInput: string;
  filePath: string;
  filePreviewUrl: string;
  rapidIdInput: string;
  urlValue: string;
  thumbnailPath: string;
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
  filePreviewUrl: "",
  rapidIdInput: "",
  urlValue: "",
  thumbnailPath: "",
};

export const MAX_RAPID_ID = 9007199254740991;

export function buildFormState(content: Content): EditFormState {
  const baseState: EditFormState = {
    ...EMPTY_FORM_STATE,
    tagsInput: formatTagsInput(content.tags),
    rapidIdInput: String(getContentRapidId(content)),
  };

  switch (content.content_type) {
    case CONTENT_TYPE.TEXT: {
      return { ...baseState, textContent: content.text_value || "", noteText: content.note_text || "" };
    }
    case CONTENT_TYPE.FILE: {
      const filePath = content.file_path || "";
      return { ...baseState, noteText: content.note_text || "", filePath, filePreviewUrl: filePath };
    }
    case CONTENT_TYPE.URL: {
      return {
        ...baseState,
        noteText: content.note_text || "",
        urlValue: content.url_value || "",
        thumbnailPath: content.thumbnail_path || "",
      };
    }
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
  contentForm: UseContentFormReturn;
  editingContent: Content | undefined;
  editingContentId: ContentId | null;
  closeEditContentModal: () => void;
  updateContent: (id: ContentId, updates: Partial<Content>) => void;
  isPro: boolean;
};

export type UseEditContentFormReturn = {
  rapidIdInput: string;
  setRapidIdInput: React.Dispatch<React.SetStateAction<string>>;
  thumbnailPath: string;
  setThumbnailPath: React.Dispatch<React.SetStateAction<string>>;
  isFetchingThumbnail: boolean;
  rapidIdInputRef: React.RefObject<HTMLInputElement | null>;
  thumbnailInputRef: React.RefObject<HTMLInputElement | null>;
  hasChanges: boolean;
  handleRapidIdBlur: () => void;
  handleThumbnailSelect: (e: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  handleFetchThumbnail: () => Promise<void>;
  handleSave: () => Promise<void>;
  handleClose: () => void;
};

export function useEditContentForm(config: UseEditContentFormConfig): UseEditContentFormReturn {
  const { contentForm, editingContent, editingContentId, closeEditContentModal, updateContent, isPro } = config;
  const { t } = useI18n();
  const isDesktopApp = isTauriEnvironment();

  const [rapidIdInput, setRapidIdInput] = useState<string>("");
  const [thumbnailPath, setThumbnailPath] = useState<string>("");
  const [isFetchingThumbnail, setIsFetchingThumbnail] = useState(false);
  const rapidIdInputRef = useRef<HTMLInputElement>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);

  const { textContent, noteText, tagsInput, urlValue, media, validate, resetForm: resetFormBase } = contentForm;

  const {
    filePath,
    filePreviewUrl,
    selectedFile,
    tauriFilePath,
    clearSelectedFile,
    closeAllPreviewDialogs,
    setFileTypeError,
    setFilePath: setFilePathFromHook,
  } = media;

  const hasChanges = useMemo(() => {
    if (!editingContent) return false;

    // Rapid ID
    if (rapidIdInput !== String(getContentRapidId(editingContent))) return true;

    // Tags
    if (tagsInput !== formatTagsInput(editingContent.tags)) return true;

    // Note
    if (noteText !== (editingContent.note_text || "")) return true;

    // Content-type specific fields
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
  }, [editingContent, rapidIdInput, tagsInput, noteText, textContent, filePath, urlValue, thumbnailPath]);

  const handleRapidIdBlur = useCallback(() => {
    if (!editingContent) return;
    const parsed = parseInt(rapidIdInput.trim(), 10);
    const currentRapidId = getContentRapidId(editingContent);
    if (!rapidIdInput.trim() || isNaN(parsed) || parsed <= 0 || parsed > MAX_RAPID_ID) {
      useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
      setRapidIdInput(String(currentRapidId));
    }
  }, [rapidIdInput, editingContent, t]);

  const applyFormState = useCallback(
    (state: EditFormState): void => {
      contentForm.setTextContent(state.textContent);
      contentForm.setNoteText(state.noteText);
      contentForm.setTagsInput(state.tagsInput);
      setFilePathFromHook(state.filePath);
      setRapidIdInput(state.rapidIdInput);
      contentForm.setUrlValue(state.urlValue);
      setThumbnailPath(state.thumbnailPath);
    },
    [
      contentForm.setTextContent,
      contentForm.setNoteText,
      contentForm.setTagsInput,
      contentForm.setUrlValue,
      setFilePathFromHook,
    ],
  );

  useEffect(() => {
    if (!editingContent) {
      return;
    }

    applyFormState(buildFormState(editingContent));
    clearSelectedFile();
    closeAllPreviewDialogs();
  }, [editingContent, applyFormState, clearSelectedFile, closeAllPreviewDialogs]);

  const resetForm = useCallback(() => {
    resetFormBase();
    setRapidIdInput("");
    setThumbnailPath("");
    setFileTypeError("");
  }, [resetFormBase, setFileTypeError]);

  const handleClose = useCallback(() => {
    resetForm();
    closeEditContentModal();
  }, [resetForm, closeEditContentModal]);

  const handleThumbnailSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        return;
      }

      try {
        const savedPath = await savePageThumbnail(file);
        if (editingContentId) {
          await updateContentThumbnail(editingContentId, savedPath);
        }
        setThumbnailPath(savedPath);
        setFileTypeError("");
        e.target.value = "";
        useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("Failed to upload thumbnail:", message);
        e.target.value = "";
        useNotificationStore
          .getState()
          .enqueue({ message: `${t("editContent.thumbnailFetchError")}: ${message}`, type: "error" });
      }
    },
    [editingContentId, t],
  );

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
        isDesktopApp,
        mode: "edit",
        contentId: editingContentId,
        existingPaths: { filePath },
        selectedFile,
        filePath,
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
      if (isDesktopApp) {
        const updateResult = await safeInvoke<Content>("update_content", { input: updateInput });
        if (updateResult.ok === false) {
          console.error("Failed to update content:", updateResult.error);
          return;
        }
        updated = updateResult.data;
      } else {
        updated = { ...editingContent, ...updateInput, updated_at: Date.now() };
      }

      let updatedWithTags = isDesktopApp ? updated : { ...updated, tags: parsedTags };
      if (isDesktopApp) {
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
      }

      let updatedWithRapidId = updatedWithTags;
      if (isPro) {
        const parsedRapidId = parseInt(rapidIdInput.trim(), 10);
        const currentRapidId = getContentRapidId(editingContent);
        if (
          !isNaN(parsedRapidId) &&
          parsedRapidId > 0 &&
          parsedRapidId <= MAX_RAPID_ID &&
          parsedRapidId !== currentRapidId
        ) {
          if (isDesktopApp) {
            const rapidIdResult = await safeInvoke<Content>("update_content_rapid_id", {
              input: { id: editingContentId, rapid_id: parsedRapidId },
            });
            if (rapidIdResult.ok === false) {
              const message = rapidIdResult.error;
              useNotificationStore
                .getState()
                .enqueue({
                  message:
                    message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsedRapidId }) : message,
                  type: "error",
                });
              setRapidIdInput(String(currentRapidId));
              return;
            }
            updatedWithRapidId = {
              ...updatedWithRapidId,
              rapid_id: rapidIdResult.data.rapid_id,
              updated_at: rapidIdResult.data.updated_at,
            };
          } else {
            updatedWithRapidId = { ...updatedWithRapidId, rapid_id: parsedRapidId, updated_at: Date.now() };
          }
        } else if (
          rapidIdInput.trim() &&
          (isNaN(parsedRapidId) || parsedRapidId <= 0 || parsedRapidId > MAX_RAPID_ID)
        ) {
          useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
          setRapidIdInput(String(currentRapidId));
          return;
        }
      }

      const updates = {
        text_value: updatedWithRapidId.text_value,
        file_path: updatedWithRapidId.file_path,
        note_text: updatedWithRapidId.note_text,
        url_value: updatedWithRapidId.url_value,
        thumbnail_path: updatedWithRapidId.thumbnail_path,
        tags: updatedWithRapidId.tags,
        rapid_id: updatedWithRapidId.rapid_id,
        updated_at: updatedWithRapidId.updated_at,
      };

      updateContent(editingContentId, updates);
      playSound("/sounds/success-3.mp3");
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
    noteText,
    tagsInput,
    urlValue,
    thumbnailPath,
    updateContent,
    resetForm,
    closeEditContentModal,
    isDesktopApp,
    rapidIdInput,
    isPro,
    validate,
  ]);

  const isUrlValid = urlValue.trim() && /^https?:\/\/.+/i.test(urlValue.trim());

  const handleFetchThumbnail = useCallback(async () => {
    if (!editingContentId || !isUrlValid) {
      return;
    }

    setIsFetchingThumbnail((prev) => {
      if (prev) return prev;
      return true;
    });

    try {
      const savedPath = await captureAndSavePageThumbnail(urlValue);
      await updateContentThumbnail(editingContentId, savedPath);
      setThumbnailPath(savedPath);
      useNotificationStore.getState().enqueue({ message: t("editContent.thumbnailFetchSuccess"), type: "info" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Failed to fetch page thumbnail:", message);
      useNotificationStore
        .getState()
        .enqueue({ message: `${t("editContent.thumbnailFetchError")}: ${message}`, type: "error" });
    } finally {
      setIsFetchingThumbnail(false);
    }
  }, [editingContentId, isUrlValid, urlValue, t]);

  return {
    rapidIdInput,
    setRapidIdInput,
    thumbnailPath,
    setThumbnailPath,
    isFetchingThumbnail,
    rapidIdInputRef,
    thumbnailInputRef,
    hasChanges,
    handleRapidIdBlur,
    handleThumbnailSelect,
    handleFetchThumbnail,
    handleSave,
    handleClose,
  };
}
