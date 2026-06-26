import React, { useState, useCallback, useEffect } from "react";
import { safeInvoke } from "../../utils/safeInvoke";
import { useModalStore, useContentDataStore, useContentUiStore, useLibraryStore } from "../../store";
import { setSelectedContentId } from "../../store/stateActions";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import FilePreviewDialog from "./FilePreviewDialog";
import { TextareaWithExpandButton } from "./shared/TextareaWithExpandButton";
import { MediaContentField } from "./shared/ContentMediaFields";
import { MediaPreviewTrigger } from "./shared/MediaPreviewTrigger";
import { NoteInput } from "./shared/NoteInput";
import { TagsInput } from "./shared/TagsInput";
import { CONTENT_TYPE } from "../../constants/contentType";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import { captureAndSavePageThumbnail } from "./shared/captureAndSavePageThumbnail";
import { useContentForm } from "./shared/useContentForm";
import { buildContentInputBase, persistMediaFiles } from "./shared/contentInputBuilder";
import type { Content, ContentId, LibraryId } from "../../types";
import { getContents, setContentTags, updateContentThumbnail } from "../../api";
import { playSound } from "../../utils/sound";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";
import { useNotificationStore } from "../../store";

type ContentType = Content["content_type"];

type CreateContentInput = {
  library_id: LibraryId;
  content_type: ContentType;
  text_value: string | null;
  file_path: string | null;
  note_text: string | null;
  url_value: string | null;
  thumbnail_path: string | null;
};

function buildCreateInput(
  libraryId: LibraryId,
  contentType: ContentType,
  textContent: string,
  noteText: string,
  persistedPaths: { filePath: string | null },
  urlValue: string | null = null,
): CreateContentInput {
  const base = buildContentInputBase(contentType, textContent, noteText, persistedPaths, {
    urlValue,
    thumbnailPath: null,
  });
  return { library_id: libraryId, content_type: contentType, ...base };
}

type TabConfig = { type: ContentType };

// Custom tab order: Text → URL → File
const TAB_ORDER: ContentType[] = [CONTENT_TYPE.TEXT, CONTENT_TYPE.URL, CONTENT_TYPE.FILE];

const CONTENT_TYPE_TABS: TabConfig[] = TAB_ORDER.map((type) => ({ type }));

export async function fetchUrlThumbnail(contentId: ContentId, url: string): Promise<void> {
  try {
    const savedPath = await captureAndSavePageThumbnail(url);
    await updateContentThumbnail(contentId, savedPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Failed to auto-fetch URL thumbnail:", message);
    useNotificationStore.getState().enqueue({ message: `Failed to fetch page thumbnail: ${message}`, type: "error" });
  }
}

export function CreateContentModal(): React.JSX.Element {
  const { t } = useI18n();
  const isCreateContentModalOpen = useModalStore((s) => s.isModalOpen("createContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeCreateContentModal = useCallback(() => closeModal("createContent"), [closeModal]);
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const setLastAddedContentId = useContentUiStore((s) => s.setLastAddedContentId);

  const contentTypeLabels: Record<string, string> = Object.fromEntries(
    CONTENT_TYPE_TABS.map(({ type }) => {
      const def = contentTypeRegistry.get(type);
      return [type, def ? t(def.labelKey) : type];
    }),
  );

  const [contentType, setContentType] = useState<ContentType>(CONTENT_TYPE.TEXT);

  const {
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
    resetForm: resetFormBase,
  } = useContentForm({ mode: "create", contentType });

  const {
    filePreviewUrl,
    selectedFile,
    filePath,
    tauriFilePath,
    fileTypeError,
    isPreviewOpen: isFilePreviewDialogOpen,
    previewSrc,
    previewFilePath,
    closePreview,
    openPreview,
    setPreviewOpen: setFilePreviewOpen,
    setFilePreviewUrl,
    setSelectedFile,
  } = media;

  const resetForm = useCallback(() => {
    resetFormBase();
    setContentType(CONTENT_TYPE.TEXT);
  }, [resetFormBase]);

  const handleClose = useCallback(() => {
    resetForm();
    closeCreateContentModal();
  }, [resetForm, closeCreateContentModal]);

  useEffect(() => {
    if (previewSrc && previewSrc !== filePreviewUrl) {
      closePreview();
    }
  }, [previewSrc, filePreviewUrl, closePreview]);

  const handleSubmit = useCallback(async () => {
    if (selectedLibraryId === null) {
      return;
    }

    const { parsedTags, isValid } = validate();
    if (!isValid) {
      return;
    }

    const persistedPaths = await persistMediaFiles({
      contentType,
      mode: "create",
      selectedFile,
      filePath,
      tauriFilePath,
    });
    if (!persistedPaths) {
      return;
    }

    const createInput = buildCreateInput(
      selectedLibraryId,
      contentType,
      textContent,
      noteText,
      persistedPaths,
      contentType === CONTENT_TYPE.URL ? urlValue.trim() : null,
    );

    const createResult = await safeInvoke<Content>("create_content", { input: createInput });
    if (createResult.ok === false) {
      console.error("Failed to create content via backend:", createResult.error);
      return;
    }
    const newContent = createResult.data;

    let contentWithTags = newContent;
    if (parsedTags.length > 0) {
      try {
        const result = await setContentTags(newContent.id, parsedTags);
        contentWithTags = result.content;
        if (result.truncated_tags.length > 0) {
          useNotificationStore
            .getState()
            .enqueue({
              message: `Some tags were truncated due to exceeding ${MAX_TAG_LENGTH} characters: ${result.truncated_tags.join(", ")}`,
              type: "info",
            });
        }
      } catch (error) {
        console.error("Failed to save content tags after creation:", error);
      }
    }

    // Auto-fetch thumbnail for URL content — must complete before
    // refreshing so the content list includes the thumbnail path.
    if (contentType === CONTENT_TYPE.URL) {
      await fetchUrlThumbnail(newContent.id, urlValue.trim());
    }

    try {
      const refreshedContents = await getContents(selectedLibraryId);
      const contentDataState = useContentDataStore.getState();
      contentDataState.setContents(mergeRefreshedLibrariesContents(contentDataState.contents, refreshedContents));
    } catch (refreshError) {
      console.error("Failed to refresh library after content creation:", refreshError);
    }
    setLastAddedContentId(contentWithTags.id);
    setSelectedContentId(contentWithTags.id);
    playSound("/sounds/success-3.mp3");
    resetForm();
    closeCreateContentModal();
  }, [
    contentType,
    textContent,
    noteText,
    selectedFile,
    filePath,
    selectedLibraryId,
    validate,
    setLastAddedContentId,
    resetForm,
    closeCreateContentModal,
    urlValue,
  ]);

  let contentFields: React.JSX.Element;
  if (contentType === CONTENT_TYPE.TEXT) {
    contentFields = (
      <div className="space-y-2">
        <TextareaWithExpandButton
          value={textContent}
          onChange={setTextContent}
          placeholder={t("createContent.textPlaceholder")}
          source="create"
          autoFocus
        />
        {showTextTruncationWarning && (
          <p className="text-xs text-destructive">
            {t("createContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
          </p>
        )}
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          blurOnEnter={false}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
          }
        />
      </div>
    );
  } else if (contentType === CONTENT_TYPE.URL) {
    contentFields = (
      <div className="space-y-2">
        <textarea
          value={urlValue}
          onChange={(e) => setUrlValue(e.target.value)}
          placeholder={t("createContent.urlPlaceholder")}
          autoFocus
          className="h-40 w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant resize-none perfect-flat"
        />
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          blurOnEnter={false}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
          }
        />
      </div>
    );
  } else {
    // FILE type
    contentFields = (
      <MediaContentField
        key="file"
        inputId="file-upload"
        inputRef={fileInputRef}
        accept="*"
        onFileChange={handleFileSelect}
        hasPreview={Boolean(filePreviewUrl)}
        renderPreviewTrigger={() => (
          <MediaPreviewTrigger
            contentType={CONTENT_TYPE.FILE}
            filePath={filePath}
            src={filePreviewUrl}
            onOpenPreview={() => openPreview(filePreviewUrl, filePath)}
            ariaLabel={t("createContent.clickToPreviewFile")}
            imgAlt={t("createContent.filePreview")}
            onMediaError={() => setFilePreviewUrl("")}
          />
        )}
        onOpenFilePicker={handleDesktopFilePicker}
        onUploadClick={handleDesktopFilePicker}
        uploadLabel={t("createContent.uploadFile")}
        noteValue={noteText}
        onNoteChange={setNoteText}
        notePlaceholder={t("contentMedia.textNotePlaceholder")}
        autoFocusNoteInput
        error={fileTypeError}
      />
    );
  }

  return (
    <>
      <ModalTemplate
        isOpen={isCreateContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSubmit}
        isConfirmShortcutDisabled={isSubmitDisabled}
        title={t("createContent.title")}
        maxWidth="lg"
        footer={
          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleClose}>
              {t("createContent.cancel")}
            </ModalButton>
            <ModalButton
              variant="secondary"
              className={MODAL_FOOTER_BUTTON_CLASS}
              onClick={handleSubmit}
              disabled={isSubmitDisabled}
            >
              <span>{t("createContent.create")}</span>
            </ModalButton>
          </ModalActions>
        }
      >
        <div className="grid grid-cols-3 overflow-hidden rounded-xl">
          {CONTENT_TYPE_TABS.map(({ type }) => (
            <button
              key={type}
              type="button"
              onClick={() => setContentType(type)}
              className={[
                "flex items-center justify-center p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm font-bold",
                contentType === type ? "bg-primary" : "bg-surface hover:bg-surface-variant",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span>{contentTypeLabels[type]}</span>
            </button>
          ))}
        </div>

        <div className="w-full">{contentFields}</div>

        <TagsInput
          value={tagsInput}
          onChange={setTagsInput}
          label={t("createContent.tags")}
          placeholder={t("createContent.tagsPlaceholder")}
          removeLabel={t("common.remove")}
          warning={
            showTagTruncationWarning ?
              t("createContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })
            : null
          }
        />
      </ModalTemplate>
      <FilePreviewDialog
        isOpen={isFilePreviewDialogOpen}
        onOpenChange={setFilePreviewOpen}
        filePath={previewSrc}
        systemFilePath={previewFilePath}
      />
    </>
  );
}
