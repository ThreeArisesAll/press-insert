import React, { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore } from "../../store";
import { useI18n } from "../../i18n";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { getContentRapidId } from "../../utils/contentRapidId";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import { clearContentSelectionInStores } from "../../store/selectedContentSync";

/**
 * DeleteContentModal Component
 * Modal for confirming content deletion
 */
export const DeleteContentModal: React.FC = () => {
  const {
    isDeleteContentModalOpen,
    closeDeleteContentModal,
    deletingContentId,
    deletingContentIds,
  } = useModalStore();
  const contents = useContentStore((s) => s.contents);
  const setContents = useContentStore((s) => s.setContents);
  const { t } = useI18n();

  const resolvedDeletingContentIds =
    deletingContentIds.length > 0
      ? deletingContentIds
      : deletingContentId !== null
        ? [deletingContentId]
        : [];
  const deletingContents = resolvedDeletingContentIds
    .map((contentId) => contents.find((content) => content.id === contentId) ?? null)
    .filter((content): content is NonNullable<typeof content> => content !== null);
  const primaryDeletingContent = deletingContents[0] ?? null;
  const isBulkDelete = deletingContents.length > 1;

  // Get content to be deleted
  // Handle confirm deletion
  const handleConfirm = useCallback(async () => {
    if (resolvedDeletingContentIds.length === 0) {
      return;
    }

    try {
      for (const contentId of resolvedDeletingContentIds) {
        await invoke("delete_content", { id: contentId });
      }

      const deletedContentIdSet = new Set(resolvedDeletingContentIds);
      setContents(contents.filter((content) => !deletedContentIdSet.has(content.id)));
      clearContentSelectionInStores();
      closeDeleteContentModal();
    } catch (error) {
      console.error("Failed to delete content:", error);
    }
  }, [resolvedDeletingContentIds, setContents, contents, closeDeleteContentModal]);

  // Handle close
  const handleClose = useCallback(() => {
    closeDeleteContentModal();
  }, [closeDeleteContentModal]);

  // Keyboard events: Esc to cancel
  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (!isDeleteContentModalOpen) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);
        handleClose();
      }
    },
    [isDeleteContentModalOpen, handleClose],
  );

  useGlobalKeydown(handleGlobalKeyDown, {
    enabled: isDeleteContentModalOpen,
    priority: 110,
  });

  if (!primaryDeletingContent) {
    return null;
  }

  const contentPreview =
    primaryDeletingContent.content_type === "text"
      ? primaryDeletingContent.text_value || ""
      : primaryDeletingContent.content_type === "video"
        ? t("deleteContent.video")
        : primaryDeletingContent.content_type === "audio"
          ? t("deleteContent.audio")
          : t("deleteContent.image");
  const previewRapidIds = deletingContents.map((content) => getContentRapidId(content)).join(", ");

  return (
    <ModalTemplate
      isOpen={isDeleteContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirm}
      title={
        <span className="text-destructive">
          {isBulkDelete ? t("deleteContent.titlePlural") : t("deleteContent.titleSingular")}
        </span>
      }
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose}>
            {t("deleteContent.cancel")}
          </ModalButton>
          <ModalButton variant="destructive" onClick={handleConfirm}>
            {t("deleteContent.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      {/* Description */}
      <p className="text-sm text-foreground-variant">
        {isBulkDelete ? t("deleteContent.warningPlural") : t("deleteContent.warningSingular")}
      </p>

      <ModalSection>
        {/* Content preview */}
        <div className="p-4 bg-surface rounded-xl">
          {isBulkDelete ? (
            <>
              <p className="text-sm">{deletingContents.length} selected items</p>
              <p className="mt-2 text-sm text-foreground-variant truncate" title={previewRapidIds}>
                {t("deleteContent.rapidIds")}: {previewRapidIds}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm truncate" title={contentPreview}>
                {contentPreview.slice(0, 100)}
                {contentPreview.length > 100 ? "..." : ""}
              </p>
              <p className="text-sm text-foreground-variant mt-2">
                {t("deleteContent.rapidId")}: {getContentRapidId(primaryDeletingContent)}
              </p>
            </>
          )}
        </div>

        {/* Warning box */}
        <ModalAlert>
          {isBulkDelete
            ? t("deleteContent.warnPermanentPlural")
            : t("deleteContent.warnPermanentSingular")}
        </ModalAlert>
      </ModalSection>
    </ModalTemplate>
  );
};
