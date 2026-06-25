import React, { useCallback, useEffect } from "react";
import { useModalStore, useNotificationStore, useContentDataStore } from "../../store";
import type { ContentId } from "../../types";
import { useIsPro } from "../../store/useLicenseStore";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { Type, File, GlobeIcon } from "../Icon";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import FilePreviewDialog from "./FilePreviewDialog";
import { TagsInput } from "./shared/TagsInput";
import { useContentForm } from "./shared/useContentForm";
import { useEditContentForm, MAX_RAPID_ID } from "./shared/useEditContentForm";
import { EditTextContentForm } from "./shared/EditTextContentForm";
import { EditFileContentForm } from "./EditFileContentForm";
import { EditUrlContentForm } from "./shared/EditUrlContentForm";
import { CONTENT_TYPE } from "../../constants/contentType";
import type { Content } from "../../types";
import { getContentRapidId } from "../../utils/contentRapidId";
import { resolveImageSrc } from "../../utils/imageSrc";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH, MAX_TAGS_PER_CONTENT, MAX_TAG_LENGTH } from "../../constants/limits";

function getContentTypeMeta(contentType: Content["content_type"]): { icon: typeof Type; label: string } {
  switch (contentType) {
    case CONTENT_TYPE.TEXT:
      return { icon: Type, label: "Text" };
    case CONTENT_TYPE.FILE:
      return { icon: File, label: "File" };
    case CONTENT_TYPE.URL:
      return { icon: GlobeIcon, label: "URL" };
    default:
      return { icon: Type, label: "Text" };
  }
}

export function EditContentModal(): React.JSX.Element | null {
  const { t } = useI18n();
  const isEditContentModalOpen = useModalStore((s) => s.isModalOpen("editContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeEditContentModal = useCallback(() => closeModal("editContent"), [closeModal]);
  const editingContentId =
    useModalStore((s) => s.getModalParams("editContent")?.contentId as ContentId | undefined) ?? null;
  const contents = useContentDataStore((s) => s.contents);
  const updateContent = useContentDataStore((s) => s.updateContent);
  const isPro = useIsPro();

  const editContentTypeLabels: Record<string, string> = {
    [CONTENT_TYPE.TEXT]: t("createContent.tabText"),
    [CONTENT_TYPE.FILE]: t("createContent.tabFile"),
    [CONTENT_TYPE.URL]: t("createContent.tabUrl"),
  };

  const editingContent = contents.find((c) => c.id === editingContentId);
  const contentType = editingContent?.content_type ?? CONTENT_TYPE.TEXT;
  const isDesktopApp = isTauriEnvironment();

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
    selectedFile,
    fileTypeError,
    isPreviewOpen: isFilePreviewDialogOpen,
    previewSrc,
    previewFilePath,
    setFilePreviewUrl,
    setPreviewOpen: setFilePreviewOpen,
    openPreview,
    closePreview,
  } = media;

  const editForm = useEditContentForm({
    contentForm,
    editingContent,
    editingContentId,
    closeEditContentModal,
    updateContent,
    isPro,
  });

  const {
    rapidIdInput,
    setRapidIdInput,
    thumbnailPath,
    setThumbnailPath,
    isFetchingThumbnail,
    rapidIdInputRef,
    handleRapidIdBlur,
    handleThumbnailSelect,
    handleFetchThumbnail,
    hasChanges,
    handleSave,
    handleClose,
  } = editForm;

  const isSaveDisabled = isSubmitDisabled || !hasChanges;

  const displayFilePreviewSrc = resolveImageSrc(filePreviewUrl);

  useEffect(() => {
    if (contentType === CONTENT_TYPE.FILE && previewSrc && previewSrc !== displayFilePreviewSrc) {
      closePreview();
    }
  }, [contentType, previewSrc, displayFilePreviewSrc, closePreview]);

  if (!editingContent) {
    return null;
  }

  const { icon: ContentTypeIcon, label: contentTypeLabel } = getContentTypeMeta(contentType!);

  return (
    <>
      <ModalTemplate
        isOpen={isEditContentModalOpen}
        onClose={handleClose}
        onConfirmShortcut={handleSave}
        isConfirmShortcutDisabled={isSaveDisabled}
        onEscapeKeyDown={(event) => {
          if (event.target === rapidIdInputRef.current) {
            event.preventDefault();
          }
        }}
        title={t("editContent.title")}
        maxWidth="lg"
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
        <div className="flex items-center gap-2 p-4 bg-surface rounded-xl">
          <ContentTypeIcon className="w-5 h-5 text-primary" />
          <span className="text-sm font-semibold">{editContentTypeLabels[contentType]}</span>
          <span className="ml-auto text-sm text-foreground-variant flex items-center gap-2">
            {t("editContent.rapidId")}:
            {isPro ?
              <input
                ref={rapidIdInputRef}
                type="text"
                aria-label={t("editContent.rapidId")}
                value={rapidIdInput}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, "");
                  if (!raw) {
                    setRapidIdInput("");
                    return;
                  }
                  if (raw.length > 16) return;
                  const normalized = String(parseInt(raw, 10));
                  if (Number(normalized) > MAX_RAPID_ID) return;
                  setRapidIdInput(normalized);
                }}
                onBlur={handleRapidIdBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    (e.target as HTMLInputElement).blur();
                    (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setRapidIdInput(String(getContentRapidId(editingContent)));
                    (e.target as HTMLInputElement).blur();
                    (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
                  }
                }}
                onFocus={(e) => requestAnimationFrame(() => e.target.select())}
                className="px-2 py-1 rounded-sm bg-background text-sm text-foreground text-center perfect-flat font-semibold [field-sizing:content]"
                size={Math.max(2, rapidIdInput.length || 1)}
              />
            : <span
                className="cursor-pointer"
                onClick={() =>
                  useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdProFeature"), type: "info" })
                }
              >
                {getContentRapidId(editingContent)}
              </span>
            }
          </span>
        </div>

        {contentType === CONTENT_TYPE.TEXT && (
          <EditTextContentForm
            textContent={textContent}
            onTextContentChange={setTextContent}
            noteText={noteText}
            onNoteTextChange={setNoteText}
            showTextTruncationWarning={showTextTruncationWarning}
            showNoteTruncationWarning={showNoteTruncationWarning}
            textPlaceholder={t("editContent.textPlaceholder")}
            textTruncationWarning={t("editContent.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
            noteTruncationWarning={t("editContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
          />
        )}

        {contentType === CONTENT_TYPE.FILE && (
          <EditFileContentForm
            content={editingContent}
            inputRef={fileInputRef}
            onFileChange={handleFileSelect}
            filePath={filePath}
            filePreviewUrl={filePreviewUrl}
            onOpenPreview={(src) => openPreview(src, filePath)}
            onMediaError={() => setFilePreviewUrl("")}
            onOpenFilePicker={isDesktopApp ? handleDesktopFilePicker : () => fileInputRef.current?.click()}
            onUploadClick={isDesktopApp ? handleDesktopFilePicker : undefined}
            uploadLabel={t("editContent.uploadFile")}
            ariaLabel={t("editContent.filePreview")}
            changeFileLabel={t("editContent.changeFile")}
            noteValue={noteText}
            onNoteChange={setNoteText}
            notePlaceholder={t("contentMedia.textNotePlaceholder")}
            error={fileTypeError}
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
            showNoteTruncationWarning={showNoteTruncationWarning}
            noteTruncationWarning={t("editContent.noteTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
            urlLabel={t("editContent.urlLabel")}
            urlPlaceholder={t("editContent.urlPlaceholder")}
            fetchThumbnailLabel={t("editContent.fetchThumbnail")}
            thumbnailPreviewLabel={t("editContent.thumbnailPreview")}
            changeFileLabel={t("contentMedia.changeFile")}
          />
        )}

        <TagsInput
          value={tagsInput}
          onChange={setTagsInput}
          label={t("editContent.tags")}
          placeholder={t("editContent.tagsPlaceholder")}
          removeLabel={t("editContent.remove")}
          warning={
            showTagTruncationWarning ?
              t("editContent.tagTruncationWarning", { maxLength: MAX_TAG_LENGTH, maxCount: MAX_TAGS_PER_CONTENT })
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
