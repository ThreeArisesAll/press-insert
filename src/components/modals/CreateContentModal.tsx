import React, { useState, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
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
import { RapidAliasInput } from "./shared/RapidAliasInput";
import { CONTENT_TYPE } from "../../constants/contentType";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import { useContentForm } from "./shared/useContentForm";
import { buildContentInputBase, persistMediaFiles } from "./shared/contentInputBuilder";
import type { Content, LibraryId } from "../../types";
import { getContents, setContentTags } from "../../api";
import { playSound } from "../../utils/sound";
import { mergeRefreshedLibrariesContents } from "../../utils/libraryContentSync";
import { insertContentWithPositionShift } from "../../utils/contentPlacement";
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
  rapid_alias: string | null;
};

function buildCreateInput(
  libraryId: LibraryId,
  contentType: ContentType,
  textContent: string,
  noteText: string,
  persistedPaths: { filePath: string | null },
  urlValue: string | null = null,
  rapidAlias: string | null = null,
): CreateContentInput {
  const base = buildContentInputBase(contentType, textContent, noteText, persistedPaths, {
    urlValue,
    thumbnailPath: null,
  });
  return { library_id: libraryId, content_type: contentType, ...base, rapid_alias: rapidAlias };
}

type TabConfig = { type: ContentType };

const TAB_ORDER: ContentType[] = [CONTENT_TYPE.TEXT, CONTENT_TYPE.URL, CONTENT_TYPE.FILE];

const CONTENT_TYPE_TABS: TabConfig[] = TAB_ORDER.map((type) => ({ type }));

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
    setPreviewOpen: setFilePreviewOpen,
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
      rapidAlias.trim() || null,
    );

    let newContent: Content;
    try {
      newContent = await invoke<Content>("create_content", { input: createInput });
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
        />
        {showTextTruncationWarning && (
          <p className="text-xs text-destructive bg-destructive/20 rounded-xl p-4">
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
      <div className="space-y-4 flex flex-col">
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
        successRef={successRef}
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
                "flex items-center justify-center p-4 transition-colors duration-200 perfect-flat text-foreground uppercase text-sm font-semibold",
                contentType === type ? "bg-secondary" : "bg-surface hover:bg-primary",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span>{contentTypeLabels[type]}</span>
            </button>
          ))}
        </div>

        <div className="w-full">{contentFields}</div>

        <RapidAliasInput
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
