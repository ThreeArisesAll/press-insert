import React, { useCallback, useEffect, useRef } from "react";
import { useModalStore } from "../../store";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import { placeTextCursorAtEnd } from "./shared/placeTextCursorAtEnd";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH } from "../../constants/limits";
import { playSound } from "../../utils/sound";

/**
 * FullTextEditorModal Component
 * Modal for editing long text content with a larger, more comfortable textarea
 */
export const FullTextEditorModal: React.FC = () => {
  const { t } = useI18n();
  const isFullTextEditorModalOpen = useModalStore((s) => s.isModalOpen("fullTextEditor"));
  const closeModal = useModalStore((s) => s.closeModal);
  const updateModalParams = useModalStore((s) => s.updateModalParams);
  const params = useModalStore((s) => s.getModalParams("fullTextEditor"));
  const longTextEditValue = (params?.value as string | undefined) ?? "";
  const longTextEditSource = (params?.source as "create" | "edit" | null | undefined) ?? null;
  const longTextEditPlaceholder = (params?.placeholder as string | undefined) ?? "Enter text content...";
  const closeFullTextEditorModal = useCallback(() => closeModal("fullTextEditor"), [closeModal]);
  const updateLongTextEditValue = useCallback(
    (value: string) => updateModalParams("fullTextEditor", { value }),
    [updateModalParams],
  );
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldPlaceCursorAtEndRef = useRef(false);

  // Local state for editing (only commit to store on save)
  const [localValue, setLocalValue] = React.useState(longTextEditValue);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = React.useState(false);

  // Reset local value when modal opens with new value
  useEffect(() => {
    if (isFullTextEditorModalOpen) {
      shouldPlaceCursorAtEndRef.current = true;
      setLocalValue(longTextEditValue);
    }
  }, [isFullTextEditorModalOpen, longTextEditValue]);

  useEffect(() => {
    if (!isFullTextEditorModalOpen || !textareaRef.current || !shouldPlaceCursorAtEndRef.current) {
      return;
    }

    textareaRef.current.focus();
    placeTextCursorAtEnd(textareaRef.current);

    if (textareaRef.current.value === longTextEditValue) {
      shouldPlaceCursorAtEndRef.current = false;
    }
  }, [isFullTextEditorModalOpen, localValue, longTextEditValue]);

  const handleTextareaFocus = useCallback(
    (event: React.FocusEvent<HTMLTextAreaElement>) => {
      if (!shouldPlaceCursorAtEndRef.current) {
        return;
      }

      placeTextCursorAtEnd(event.currentTarget);

      if (event.currentTarget.value === longTextEditValue) {
        shouldPlaceCursorAtEndRef.current = false;
      }
    },
    [longTextEditValue],
  );

  const handleClose = useCallback(() => {
    setLocalValue("");
    closeFullTextEditorModal();
  }, [closeFullTextEditorModal]);

  const hasChanges = localValue !== longTextEditValue;

  const handleSave = useCallback(() => {
    if (localValue.length > MAX_TEXT_LENGTH) {
      setShowTextTruncationWarning(true);
      return;
    }
    updateLongTextEditValue(localValue);
    playSound("/sounds/success-3.mp3");
    // Defer close to let TextareaWithExpandButton read the updated params
    // before closeModal deletes them from the store.
    setTimeout(() => {
      setLocalValue("");
      closeFullTextEditorModal();
    }, 0);
  }, [localValue, updateLongTextEditValue, closeFullTextEditorModal]);

  if (!longTextEditSource) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isFullTextEditorModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleSave}
      isConfirmShortcutDisabled={!hasChanges}
      title={t("fullTextEditor.title")}
      maxWidth="full"
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleClose}>
            {t("fullTextEditor.cancel")}
          </ModalButton>
          <ModalButton
            variant="secondary"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleSave}
            disabled={!hasChanges}
          >
            {t("fullTextEditor.save")}
          </ModalButton>
        </ModalActions>
      }
    >
      <textarea
        ref={textareaRef}
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onFocus={handleTextareaFocus}
        placeholder={longTextEditPlaceholder}
        className="block w-full h-[65vh] p-4 text-sm bg-surface rounded-xl resize-none overflow-y-auto scrollbar-hide transition-colors duration-200 placeholder:text-foreground-variant perfect-flat"
        data-modal-autofocus
        autoFocus
        maxLength={MAX_TEXT_LENGTH}
      />
      {showTextTruncationWarning && (
        <p className="text-xs text-destructive mt-2.5">
          {t("fullTextEditor.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
        </p>
      )}
    </ModalTemplate>
  );
};
