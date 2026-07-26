import React, { useState, useCallback, useEffect } from "react";
import { createContent } from "../../api";
import { useModalStore, useContentDataStore, useContentUiStore, useLibraryStore } from "../../store";
import { selectSingleContent } from "../../store/stateActions";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, useModalSuccess } from "./common/ModalTemplate";
import FilePreviewDialog from "./FilePreviewDialog";
import { TextareaWithExpandButton } from "./shared/TextareaWithExpandButton";
import { MediaContentField } from "./shared/ContentMediaFields";
import { MediaPreviewTrigger } from "./shared/MediaPreviewTrigger";
import { NoteInput } from "./shared/NoteInput";
import { TagsInput } from "./shared/TagsInput";
import { blurOnEnterKeydown } from "./shared/blurOnEnter";
import { RapidAliasInput } from "./shared/RapidAliasInput";
import { CONTENT_TYPE } from "../../constants/contentType";
import { useContentForm } from "./shared/useContentForm";
import { buildContentInputBase, persistMediaFiles } from "./shared/contentInputBuilder";
import type { Content } from "../../types";
import { getContents, setContentTags } from "../../api";
import { playSound } from "../../utils/sound";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_NOTE_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";
import { useNotificationStore } from "../../store";
import { isDesktopE2EMode } from "../../utils/desktopE2E";

type ContentType = Content["content_type"];

const TAB_ORDER: ContentType[] = [CONTENT_TYPE.TEXT, CONTENT_TYPE.URL, CONTENT_TYPE.FILE];

export function CreateContentModal(): React.JSX.Element {
  const { t } = useI18n();
  const isCreateContentModalOpen = useModalStore((s) => s.isModalOpen("createContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeCreateContentModal = useCallback(() => closeModal("createContent"), [closeModal]);
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const setLastAddedContentId = useContentUiStore((s) => s.setLastAddedContentId);

  const contentTypeLabels: Record<string, string> = {
    [CONTENT_TYPE.TEXT]: t("createContent.tabText"),
    [CONTENT_TYPE.URL]: t("createContent.tabUrl"),
    [CONTENT_TYPE.FILE]: t("createContent.tabFile"),
  };
  const { markSuccess, successRef } = useModalSuccess();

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
    setFilePreviewUrl,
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

    const persistedPaths = await persistMediaFiles({ contentType, mode: "create", tauriFilePath });
    if (!persistedPaths) {
      return;
    }

    const createInput = {
      library_id: selectedLibraryId,
      content_type: contentType,
      ...buildContentInputBase(contentType, textContent, noteText, persistedPaths, {
        urlValue: contentType === CONTENT_TYPE.URL ? urlValue.trim() : null,
        thumbnailPath: null,
      }),
      rapid_alias: rapidAlias.trim() || null,
    };

    let newContent: Content;
    try {
      newContent = await createContent(
        createInput.library_id,
        createInput.content_type,
        createInput.text_value,
        createInput.file_path,
        createInput.note_text,
        createInput.url_value,
        createInput.thumbnail_path,
        createInput.rapid_alias,
      );
    } catch (error) {
      console.error("Failed to create content via backend:", error);
      return;
    }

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

    try {
      const refreshedContents = await getContents(selectedLibraryId);
      const contentDataState = useContentDataStore.getState();
      contentDataState.setContents(mergeRefreshedLibrariesContents(contentDataState.contents, refreshedContents));
    } catch (refreshError) {
      console.error("Failed to refresh library after content creation:", refreshError);
      const contentDataState = useContentDataStore.getState();
      contentDataState.setContents(insertContentWithPositionShift(contentDataState.contents, contentWithTags));
    }
    setLastAddedContentId(contentWithTags.id);
    selectSingleContent(contentWithTags.id, "content-list");
    playSound("/sounds/success-3.mp3");
    markSuccess();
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
    rapidAlias,
  ]);

  let contentFields: React.JSX.Element;
  if (contentType === CONTENT_TYPE.TEXT) {
    contentFields = (
      <div className="space-y-4">
        <TextareaWithExpandButton
          value={textContent}
          onChange={setTextContent}
          placeholder={t("createContent.textPlaceholder")}
          source="create"
          autoFocus
          className="rounded-t-xl"
          truncationWarning={
            showTextTruncationWarning ? t("createContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
          }
        />
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_NOTE_LENGTH }) : null
          }
        />
      </div>
    );
  } else if (contentType === CONTENT_TYPE.URL) {
    contentFields = (
      <div className="space-y-4 flex flex-col">
        <textarea
          value={urlValue}
          rows={5}
          onChange={(e) => setUrlValue(e.target.value)}
          placeholder={t("createContent.urlPlaceholder")}
          autoFocus
          className="w-full p-4 rounded-xl bg-surface text-xs text-foreground placeholder:text-foreground-variant resize-none perfect-flat"
        />
        <NoteInput
          value={noteText}
          onChange={setNoteText}
          warning={
            showNoteTruncationWarning ? t("createContent.noteTruncationWarning", { maxLength: MAX_NOTE_LENGTH }) : null
          }
        />
      </div>
    );
  } else {
    contentFields = (
      <>
        <MediaContentField
          key="file"
          inputRef={fileInputRef}
          accept="*"
          onFileChange={handleFileSelect}
          hasPreview={Boolean(filePreviewUrl)}
          renderPreviewTrigger={() => (
            <MediaPreviewTrigger
              filePath={filePath}
              src={filePreviewUrl}
              onOpenPreview={() => openPreview(filePreviewUrl, filePath)}
              ariaLabel={t("createContent.clickToPreviewFile")}
              imgAlt={t("createContent.filePreview")}
              onMediaError={() => setFilePreviewUrl("")}
            />
          )}
          onOpenFilePicker={handleDesktopFilePicker}
          uploadLabel={t("createContent.uploadFile")}
          noteValue={noteText}
          onNoteChange={setNoteText}
          error={fileTypeError}
        />
        {isDesktopE2EMode() && (
          <input
            id="desktop-e2e-create-content-file-path"
            type="text"
            value={tauriFilePath}
            onChange={(event) => media.selectFileFromPath(event.target.value)}
            aria-label="Desktop E2E file path"
          />
        )}
      </>
    );
  }

  return (
    <>
      <ModalTemplate
        isOpen={isCreateContentModalOpen}
        onClose={handleClose}
        successRef={successRef}
        onConfirmShortcut={handleSubmit}
        isConfirmShortcutDisabled={isSubmitDisabled}
        title={t("createContent.title")}
        maxWidth="full"
        footer={
          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleClose}>
              {t("createContent.cancel")}
            </ModalButton>
            <ModalButton
              id="desktop-e2e-create-content-submit"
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
          {TAB_ORDER.map((type) => (
            <button
              key={type}
              id={isDesktopE2EMode() ? `desktop-e2e-create-content-tab-${type}` : undefined}
              type="button"
              onClick={() => setContentType(type)}
              className={`flex items-center justify-center p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-xs font-semibold ${contentType === type ? "bg-secondary" : "bg-surface hover:bg-primary"}`}
            >
              <span>{contentTypeLabels[type]}</span>
            </button>
          ))}
        </div>

        <div className="w-full">{contentFields}</div>

        <RapidAliasInput
          id="desktop-e2e-create-content-rapid-alias"
          value={rapidAlias}
          onChange={setRapidAlias}
          label={t("rapidAlias.label")}
          placeholder={t("rapidAlias.placeholder")}
        />

        <TagsInput
          value={tagsInput}
          onChange={setTagsInput}
          label={t("createContent.tags")}
          placeholder={t("createContent.tagsPlaceholder")}
          blockNewlines
          onKeyDown={blurOnEnterKeydown}
          warning={
            showTagTruncationWarning ?
              t("createContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })
            : null
          }
        />
      </ModalTemplate>
      <FilePreviewDialog
        isOpen={isFilePreviewDialogOpen}
        onOpenChange={closePreview}
        filePath={previewSrc}
        systemFilePath={previewFilePath}
      />
    </>
  );
}
