import React, { useCallback } from "react";
import { useModalStore, useContentDataStore } from "../../store";
import { deleteContent } from "../../api";
import { CONTENT_TYPE } from "../../constants/contentType";
import { useI18n } from "../../i18n";
import { getContentRapidId } from "../../utils/contentRapidId";
import { playSound } from "../../utils/sound";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { ContentPreviewCard } from "./shared/ContentPreviewCard";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import { clearContentSelection } from "../../store/stateActions";
import type { ContentId } from "../../types";

export const DeleteContentModal: React.FC = () => {
  const isDeleteContentModalOpen = useModalStore((s) => s.isModalOpen("deleteContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeDeleteContentModal = useCallback(() => closeModal("deleteContent"), [closeModal]);
  const params = useModalStore((s) => s.getModalParams("deleteContent"));
  const deletingContentId = (params?.contentId as ContentId | undefined) ?? null;
  const deletingContentIds = (params?.contentIds as ContentId[] | undefined) ?? [];
  const contents = useContentDataStore((s) => s.contents);
  const setContents = useContentDataStore((s) => s.setContents);
  const { t } = useI18n();
  const { markSuccess, successRef } = useModalSuccess();

  const resolvedDeletingContentIds =
    deletingContentIds.length > 0 ? deletingContentIds
    : deletingContentId !== null ? [deletingContentId]
    : [];
  const deletingContents = resolvedDeletingContentIds
    .map((contentId) => contents.find((content) => content.id === contentId) ?? null)
    .filter((content): content is NonNullable<typeof content> => content !== null);
  const primaryDeletingContent = deletingContents[0] ?? null;
  const isBulkDelete = deletingContents.length > 1;

  const handleConfirm = useCallback(async () => {
    if (resolvedDeletingContentIds.length === 0) {
      return;
    }

    try {
      for (const contentId of resolvedDeletingContentIds) {
        await deleteContent(contentId);
      }

      const deletedContentIdSet = new Set(resolvedDeletingContentIds);
      setContents(contents.filter((content) => !deletedContentIdSet.has(content.id)));
      clearContentSelection();
      playSound("/sounds/success-3.mp3");
      markSuccess();
      closeDeleteContentModal();
    } catch (error) {
      console.error("Failed to delete content:", error);
    }
  }, [resolvedDeletingContentIds, setContents, contents, closeDeleteContentModal, markSuccess]);

  const handleClose = useCallback(() => {
    closeDeleteContentModal();
  }, [closeDeleteContentModal]);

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

  useGlobalKeydown(handleGlobalKeyDown, { enabled: isDeleteContentModalOpen, priority: 110 });

  if (!primaryDeletingContent) {
    return null;
  }
  const contentPreview =
    primaryDeletingContent.content_type === CONTENT_TYPE.TEXT ? primaryDeletingContent.text_value || ""
    : primaryDeletingContent.content_type === CONTENT_TYPE.URL ? primaryDeletingContent.url_value || ""
    : "";
  const previewRapidIds = deletingContents.map((content) => getContentRapidId(content)).join(", ");

  return (
    <ModalTemplate
      isOpen={isDeleteContentModalOpen}
      onClose={handleClose}
      successRef={successRef}
      onConfirmShortcut={handleConfirm}
      title={
        <span className="text-destructive">
          {isBulkDelete ? t("deleteContent.titlePlural") : t("deleteContent.titleSingular")}
        </span>
      }
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleClose}>
            {t("deleteContent.cancel")}
          </ModalButton>
          <ModalButton variant="destructive" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleConfirm}>
            {t("deleteContent.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      <p className="text-xs text-foreground bg-foreground/20 rounded-xl p-4">
        {isBulkDelete ? t("deleteContent.warningPlural") : t("deleteContent.warningSingular")}
      </p>

      <ModalSection>
        <div className="p-4 bg-surface rounded-xl">
          {isBulkDelete ?
            <>
              <p className="text-sm">{t("deleteContent.count", { count: deletingContents.length })}</p>
              <p className="mt-1 truncate text-sm text-foreground-variant" title={previewRapidIds}>
                {t("deleteContent.rapidIds")}: {previewRapidIds}
              </p>
            </>
          : <ContentPreviewCard
              content={primaryDeletingContent}
              previewText={contentPreview}
              rapidIdLabel={t("deleteContent.rapidId")}
            />
          }
        </div>

        <ModalAlert>
          {isBulkDelete ? t("deleteContent.warnPermanentPlural") : t("deleteContent.warnPermanentSingular")}
        </ModalAlert>
      </ModalSection>
    </ModalTemplate>
  );
};
