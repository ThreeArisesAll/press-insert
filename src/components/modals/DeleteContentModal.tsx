import React, { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useModalStore, useContentStore, useAppStore } from "../../store";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
import { getContentDisplayId } from "../../utils/contentDisplayId";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "../../hooks/useGlobalKeydown";

/**
 * DeleteContentModal Component
 * Modal for confirming content deletion
 */
export const DeleteContentModal: React.FC = () => {
  const { isDeleteContentModalOpen, closeDeleteContentModal, deletingContentId } = useModalStore();
  const contents = useContentStore((s) => s.contents);
  const removeContent = useContentStore((s) => s.removeContent);
  const deleteAppContent = useAppStore((state) => state.deleteContent);

  // Get content to be deleted
  const deletingContent = contents.find((c) => c.id === deletingContentId);

  // Handle confirm deletion
  const handleConfirm = useCallback(async () => {
    if (deletingContentId === null) {
      return;
    }

    try {
      await invoke("delete_content", { id: deletingContentId });
      removeContent(deletingContentId);
      deleteAppContent(deletingContentId);
      closeDeleteContentModal();
    } catch (error) {
      console.error("Failed to delete content:", error);
    }
  }, [deletingContentId, removeContent, deleteAppContent, closeDeleteContentModal]);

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
    [isDeleteContentModalOpen, handleClose]
  );

  useGlobalKeydown(handleGlobalKeyDown, {
    enabled: isDeleteContentModalOpen,
    priority: 110,
  });

  if (!deletingContent) {
    return null;
  }

  const contentPreview =
    deletingContent.content_type === "text"
      ? deletingContent.text_value || ""
      : deletingContent.content_type === "video"
      ? "[Video]"
      : deletingContent.content_type === "audio"
      ? "[Audio]"
      : "[Image]";

  return (
    <ModalTemplate
      isOpen={isDeleteContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirm}
      title={<span className="text-destructive">Delete Content</span>}
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose}>
            Cancel
          </ModalButton>
          <ModalButton variant="destructive" onClick={handleConfirm}>
            Confirm
          </ModalButton>
        </ModalActions>
      }
    >
      {/* Description */}
      <p className="text-sm text-foreground-variant">
        You are about to delete this content. This action cannot be undone!
      </p>

      <ModalSection>
        {/* Content preview */}
        <div className="p-4 bg-surface rounded-xl">
          <p className="text-sm truncate" title={contentPreview}>
            {contentPreview.slice(0, 100)}
            {contentPreview.length > 100 ? "..." : ""}
          </p>
          <p className="text-sm text-foreground-variant mt-2">
            ID: {getContentDisplayId(deletingContent)}
          </p>
        </div>

        {/* Warning box */}
        <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20">
          <p className="text-sm font-semibold text-destructive">
            Warning: This content will be permanently lost after deletion.
          </p>
        </div>
      </ModalSection>
    </ModalTemplate>
  );
};
