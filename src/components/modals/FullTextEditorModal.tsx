import React, { useCallback, useEffect, useRef } from "react";
import { useModalStore } from "../../store";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";

/**
 * FullTextEditorModal Component
 * Modal for editing long text content with a larger, more comfortable textarea
 */
export const FullTextEditorModal: React.FC = () => {
  const {
    isFullTextEditorModalOpen,
    longTextEditValue,
    longTextEditSource,
    longTextEditPlaceholder,
    closeFullTextEditorModal,
    updateLongTextEditValue,
  } = useModalStore();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Local state for editing (only commit to store on save)
  const [localValue, setLocalValue] = React.useState(longTextEditValue);

  // Reset local value when modal opens with new value
  useEffect(() => {
    if (isFullTextEditorModalOpen) {
      setLocalValue(longTextEditValue);
    }
  }, [isFullTextEditorModalOpen, longTextEditValue]);

  useEffect(() => {
    if (!isFullTextEditorModalOpen || !textareaRef.current) {
      return;
    }

    textareaRef.current.focus();
  }, [isFullTextEditorModalOpen]);

  const handleClose = useCallback(() => {
    setLocalValue("");
    closeFullTextEditorModal();
  }, [closeFullTextEditorModal]);

  const handleSave = useCallback(() => {
    updateLongTextEditValue(localValue);
    handleClose();
  }, [localValue, updateLongTextEditValue, handleClose]);

  if (!longTextEditSource) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isFullTextEditorModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleSave}
      title="Edit Text"
      maxWidth="full"
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose}>
            Cancel
          </ModalButton>
          <ModalButton variant="secondary" onClick={handleSave}>
            Save
          </ModalButton>
        </ModalActions>
      }
    >
      <textarea
        ref={textareaRef}
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        placeholder={longTextEditPlaceholder}
        className="block w-full h-[65vh] p-4 text-sm bg-surface rounded-xl resize-none overflow-y-auto scrollbar-hide transition-colors duration-200 perfect-flat"
        data-modal-autofocus
        autoFocus
      />
    </ModalTemplate>
  );
};
