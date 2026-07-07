import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";
import { MAX_LIBRARY_NAME } from "../../constants/limits";
import { playSound } from "../../utils/sound";

export interface RenameLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRenameLibrary: (libraryId: string, newName: string) => void;
  libraryId: string;
  libraryName: string;
}

export const RenameLibraryModal: React.FC<RenameLibraryModalProps> = ({
  isOpen,
  onClose,
  onRenameLibrary,
  libraryId,
  libraryName,
}) => {
  const { t } = useI18n();
  const [newName, setNewName] = useState(libraryName);
  const { markSuccess, successRef } = useModalSuccess();

  useEffect(() => {
    setNewName(libraryName);
  }, [libraryName, isOpen]);

  const isSaveDisabled = !newName.trim() || newName === libraryName;

  const handleConfirm = () => {
    if (isSaveDisabled) {
      return;
    }

    onRenameLibrary(libraryId, newName.trim());
    playSound("/sounds/success-3.mp3");
    markSuccess();
    onClose();
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onConfirmShortcut={handleConfirm}
      isConfirmShortcutDisabled={isSaveDisabled}
      title={t("renameLibrary.title")}
      maxWidth="lg"
    >
      <ModalSection>
        <ModalSection>
          <input
            id="library-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t("renameLibrary.placeholder")}
            className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            maxLength={MAX_LIBRARY_NAME}
            autoFocus
          />
          <p className="text-xs text-foreground-variant text-right">
            {t("renameLibrary.charCount", { length: newName.length, max: MAX_LIBRARY_NAME })}
          </p>
        </ModalSection>
      </ModalSection>

      <ModalActions>
        <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose} type="button">
          {t("renameLibrary.cancel")}
        </ModalButton>
        <ModalButton
          variant="secondary"
          className={MODAL_FOOTER_BUTTON_CLASS}
          type="button"
          onClick={handleConfirm}
          disabled={isSaveDisabled}
        >
          {t("renameLibrary.save")}
        </ModalButton>
      </ModalActions>
    </ModalTemplate>
  );
};
