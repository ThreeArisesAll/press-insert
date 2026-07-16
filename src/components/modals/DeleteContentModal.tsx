import React from "react";
import { useModalStore, useContentDataStore } from "../../store";
import { deleteContent } from "../../api";
import { CONTENT_TYPE } from "../../constants/contentType";
import { useI18n } from "../../i18n";
import { getContentRapidId } from "../../utils/contentRapidId";
import { playSound } from "../../utils/sound";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { ContentPreviewCard } from "./shared/ContentPreviewCard";
import { clearContentSelection } from "../../store/stateActions";
import type { ContentId } from "../../types";

export const DeleteContentModal: React.FC = () => {
  const isDeleteContentModalOpen = useModalStore((s) => s.isModalOpen("deleteContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeDeleteContentModal = () => closeModal("deleteContent");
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

  const handleConfirm = async () => {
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
  };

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
      onClose={closeDeleteContentModal}
      successRef={successRef}
      onConfirmShortcut={handleConfirm}
      title={
        <span className="text-destructive">
          {isBulkDelete ? t("deleteContent.titlePlural") : t("deleteContent.titleSingular")}
        </span>
      }
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={closeDeleteContentModal}>
            {t("deleteContent.cancel")}
          </ModalButton>
          <ModalButton variant="destructive" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleConfirm}>
            {t("deleteContent.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="relative flex flex-col mb-4">
          <p className="text-xs text-foreground bg-foreground/20 rounded-t-xl p-4">
            {isBulkDelete ? t("deleteContent.warningPlural") : t("deleteContent.warningSingular")}
          </p>
          <div className="p-4 bg-surface">
            {isBulkDelete ?
              <>
                <p className="text-xs">{t("deleteContent.count", { count: deletingContents.length })}</p>
                <p className="mt-1 truncate text-xs text-foreground-variant" title={previewRapidIds}>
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
          <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">
            {isBulkDelete ? t("deleteContent.warnPermanentPlural") : t("deleteContent.warnPermanentSingular")}
          </p>
        </div>
      </ModalSection>
    </ModalTemplate>
  );
};
