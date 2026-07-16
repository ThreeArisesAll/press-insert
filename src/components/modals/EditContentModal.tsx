import React, { useCallback, useEffect } from "react";
import { useModalStore, useContentDataStore } from "../../store";
import type { ContentId } from "../../types";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, useModalSuccess } from "./common/ModalTemplate";
import FilePreviewDialog from "./FilePreviewDialog";
import { TagsInput } from "./shared/TagsInput";
import { blurOnEnterKeydown } from "./shared/blurOnEnter";
import { RapidAliasInput } from "./shared/RapidAliasInput";
import { useContentForm } from "./shared/useContentForm";
import { useEditContentForm } from "./shared/useEditContentForm";
import { EditTextContentForm } from "./shared/EditTextContentForm";
import { MediaContentField } from "./shared/ContentMediaFields";
import { MediaPreviewTrigger } from "./shared/MediaPreviewTrigger";
import { EditUrlContentForm } from "./shared/EditUrlContentForm";
import { CONTENT_TYPE } from "../../constants/contentType";
import { resolveMediaSrc } from "../../utils/mediaSrc";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_NOTE_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";

export function EditContentModal(): React.JSX.Element | null {
  const { t } = useI18n();
  const isEditContentModalOpen = useModalStore((s) => s.isModalOpen("editContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeEditContentModal = useCallback(() => closeModal("editContent"), [closeModal]);
  const editingContentId =
    useModalStore((s) => s.getModalParams("editContent")?.contentId as ContentId | undefined) ?? null;
  const contents = useContentDataStore((s) => s.contents);
  const updateContent = useContentDataStore((s) => s.updateContent);

  const editingContent = contents.find((c) => c.id === editingContentId);
  const contentType = editingContent?.content_type ?? CONTENT_TYPE.TEXT;

  const contentForm = useContentForm({ mode: "edit", contentType });

  const {
    textContent,
    setTextContent,
    noteText,
    setNoteText,
    tagsInput,
    setTagsInput,
    urlValue,
    handleDesktopFilePicker,
    setUrlValue,
    rapidAlias,
    setRapidAlias,
    showTagTruncationWarning,
    showTextTruncationWarning,
    showNoteTruncationWarning,
    fileInputRef,
    media,
    handleFileSelect,
    isSubmitDisabled,
  } = contentForm;

  const {
    filePath,
    filePreviewUrl,
    fileTypeError,
    isPreviewOpen: isFilePreviewDialogOpen,
    previewSrc,
    previewFilePath,
    setFilePreviewUrl,
    openPreview,
    closePreview,
  } = media;

  const { markSuccess, successRef } = useModalSuccess();

  const editForm = useEditContentForm({
    contentForm,
    editingContent,
    editingContentId,
    closeEditContentModal,
    updateContent,
    markSuccess,
  });

  const {
    thumbnailPath,
    setThumbnailPath,
    isFetchingThumbnail,
    thumbnailError,
    handleThumbnailSelect,
    handleFetchThumbnail,
    hasChanges,
    handleSave,
    handleClose,
  } = editForm;

  const isSaveDisabled = isSubmitDisabled || !hasChanges;

  const displayFilePreviewSrc = resolveMediaSrc(filePreviewUrl);

  useEffect(() => {
    if (contentType === CONTENT_TYPE.FILE && previewSrc && previewSrc !== displayFilePreviewSrc) {
      closePreview();
    }
  }, [contentType, previewSrc, displayFilePreviewSrc, closePreview]);

  if (!editingContent) {
    return null;
  }

  return (
    <>
      <ModalTemplate
        isOpen={isEditContentModalOpen}
        onClose={handleClose}
        successRef={successRef}
        onConfirmShortcut={handleSave}
        isConfirmShortcutDisabled={isSaveDisabled}
        title={t("editContent.title")}
        maxWidth="full"
        footer={
          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleClose}>
              {t("editContent.cancel")}
            </ModalButton>
            <ModalButton
              variant="secondary"
              className={MODAL_FOOTER_BUTTON_CLASS}
              onClick={handleSave}
              disabled={isSaveDisabled}
            >
              <span>{t("editContent.save")}</span>
            </ModalButton>
          </ModalActions>
        }
      >
        {contentType === CONTENT_TYPE.TEXT && (
          <EditTextContentForm
            textContent={textContent}
            onTextContentChange={setTextContent}
            noteText={noteText}
            onNoteTextChange={setNoteText}
            textPlaceholder={t("editContent.textPlaceholder")}
            textTruncationWarning={
              showTextTruncationWarning ? t("editContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH }) : null
            }
            noteTruncationWarning={
              showNoteTruncationWarning ? t("editContent.noteTruncationWarning", { maxLength: MAX_NOTE_LENGTH }) : null
            }
          />
        )}

        {contentType === CONTENT_TYPE.URL && (
          <EditUrlContentForm
            urlValue={urlValue}
            onUrlValueChange={setUrlValue}
            thumbnailPath={thumbnailPath}
            onThumbnailPathChange={setThumbnailPath}
            isFetchingThumbnail={isFetchingThumbnail}
            onFetchThumbnail={handleFetchThumbnail}
            onThumbnailSelect={handleThumbnailSelect}
            onOpenImagePreview={openPreview}
            noteText={noteText}
            onNoteTextChange={setNoteText}
            noteTruncationWarning={
              showNoteTruncationWarning ? t("editContent.noteTruncationWarning", { maxLength: MAX_NOTE_LENGTH }) : null
            }
            urlPlaceholder={t("editContent.urlPlaceholder")}
            fetchThumbnailLabel={t("editContent.fetchThumbnail")}
            thumbnailPreviewLabel={t("editContent.thumbnailPreview")}
            changeFileLabel={t("contentMedia.changeFile")}
            thumbnailError={thumbnailError}
          />
        )}

        {contentType === CONTENT_TYPE.FILE && (
          <MediaContentField
            key={`file-${editingContent.id}`}
            inputRef={fileInputRef}
            accept="*"
            onFileChange={handleFileSelect}
            hasPreview={Boolean(filePreviewUrl)}
            renderPreviewTrigger={() => (
              <MediaPreviewTrigger
                filePath={filePath}
                src={displayFilePreviewSrc}
                onOpenPreview={() => openPreview(displayFilePreviewSrc, filePath)}
                ariaLabel={t("editContent.filePreview")}
                onMediaError={() => setFilePreviewUrl("")}
              />
            )}
            onOpenFilePicker={handleDesktopFilePicker}
            uploadLabel={t("editContent.uploadFile")}
            noteValue={noteText}
            onNoteChange={setNoteText}
            error={fileTypeError}
          />
        )}

        <RapidAliasInput
          value={rapidAlias}
          onChange={setRapidAlias}
          label={t("rapidAlias.label")}
          placeholder={t("rapidAlias.placeholder")}
        />

        <TagsInput
          value={tagsInput}
          onChange={setTagsInput}
          label={t("editContent.tags")}
          placeholder={t("editContent.tagsPlaceholder")}
          blockNewlines
          onKeyDown={blurOnEnterKeydown}
          warning={
            showTagTruncationWarning ?
              t("editContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })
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
