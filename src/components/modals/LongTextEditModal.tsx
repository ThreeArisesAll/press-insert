import React, { useCallback, useEffect } from "react";
import { useModalStore } from "../../store";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";

/**
 * LongTextEditModal Component
 * Modal for editing long text content with a larger, more comfortable textarea
 */
export const LongTextEditModal: React.FC = () => {
  const {
    isLongTextEditModalOpen,
    longTextEditValue,
    longTextEditSource,
    closeLongTextEditModal,
    updateLongTextEditValue,
  } = useModalStore();

  // Local state for editing (only commit to store on save)
  const [localValue, setLocalValue] = React.useState(longTextEditValue);

  // Reset local value when modal opens with new value
  useEffect(() => {
    if (isLongTextEditModalOpen) {
      setLocalValue(longTextEditValue);
    }
  }, [isLongTextEditModalOpen, longTextEditValue]);

  const handleClose = useCallback(() => {
    setLocalValue("");
    closeLongTextEditModal();
  }, [closeLongTextEditModal]);

  const handleSave = useCallback(() => {
    updateLongTextEditValue(localValue);
    handleClose();
  }, [localValue, updateLongTextEditValue, handleClose]);

  if (!longTextEditSource) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isLongTextEditModalOpen}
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
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        placeholder="Enter text content..."
        className="block w-full h-[60vh] p-4 text-sm bg-surface rounded-xl resize-none overflow-y-auto scrollbar-hide transition-colors duration-200 perfect-flat"
        autoFocus
      />
    </ModalTemplate>
  );
};
