import React, { useCallback, useEffect, useRef, useState } from "react";
import { useModalStore } from "../../store";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, useModalSuccess } from "./common/ModalTemplate";
import { placeTextCursorAtEnd } from "./shared/placeTextCursorAtEnd";
import { useI18n } from "../../i18n";
import { MAX_TEXT_LENGTH } from "../../constants/limits";
import { playSound } from "../../utils/sound";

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
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldPlaceCursorAtEndRef = useRef(false);

  const [localValue, setLocalValue] = useState(longTextEditValue);
  const [showTextTruncationWarning, setShowTextTruncationWarning] = useState(false);
  const { markSuccess, successRef } = useModalSuccess();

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
  const isOverLimit = localValue.length > MAX_TEXT_LENGTH;

  useEffect(() => {
    setShowTextTruncationWarning(localValue.length > MAX_TEXT_LENGTH);
  }, [localValue]);

  const handleSave = useCallback(() => {
    if (localValue.length > MAX_TEXT_LENGTH) {
      return;
    }
    updateModalParams("fullTextEditor", { value: localValue });
    playSound("/sounds/success-3.mp3");
    markSuccess();
    // ponytail: defer close to next tick so TextareaWithExpandButton's effect can
    // pick up the updated modal params before closeModal deletes them
    setTimeout(() => handleClose(), 0);
  }, [localValue, updateModalParams, handleClose, markSuccess]);

  if (!longTextEditSource) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isFullTextEditorModalOpen}
      onClose={handleClose}
      successRef={successRef}
      onConfirmShortcut={handleSave}
      isConfirmShortcutDisabled={!hasChanges || isOverLimit}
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
            disabled={!hasChanges || isOverLimit}
          >
            {t("fullTextEditor.save")}
          </ModalButton>
        </ModalActions>
      }
    >
      <div>
        <textarea
          ref={textareaRef}
          value={localValue}
          onChange={(e) => setLocalValue(e.target.value)}
          onFocus={handleTextareaFocus}
          placeholder={longTextEditPlaceholder}
          className={`block w-full h-[55vh] p-4 text-xs bg-surface resize-none overflow-y-auto scrollbar-hide placeholder:text-foreground-variant perfect-flat rounded-t-xl`}
          data-modal-autofocus
          autoFocus
        />
        <div
          className={`flex justify-end bg-surface-variant p-4 text-xs ${showTextTruncationWarning ? "rounded-none" : "rounded-b-xl"} ${localValue.length > MAX_TEXT_LENGTH ? "text-destructive" : "text-foreground"}`}
        >
          {localValue.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
        </div>
        {showTextTruncationWarning && (
          <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">
            {t("fullTextEditor.textTruncationWarning", { maxLength: MAX_TEXT_LENGTH })}
          </p>
        )}
      </div>
    </ModalTemplate>
  );
};
