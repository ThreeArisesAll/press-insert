import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";
import { MAX_LIBRARY_NAME } from "../../constants/limits";
import { playSound } from "../../utils/sound";

export interface RenameLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRenameLibrary: (libraryId: string, newName: string) => void | Promise<void>;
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
  const [isRenaming, setIsRenaming] = useState(false);
  const { markSuccess, successRef } = useModalSuccess();

  useEffect(() => {
    setNewName(libraryName);
    setIsRenaming(false);
  }, [libraryName, isOpen]);

  const isSaveDisabled = isRenaming || !newName.trim() || newName === libraryName;

  const handleConfirm = async () => {
    if (isSaveDisabled) return;
    setIsRenaming(true);
    try {
      await onRenameLibrary(libraryId, newName.trim());
      playSound("/sounds/success-3.mp3");
      markSuccess();
      onClose();
    } catch {
      setIsRenaming(false);
    }
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onConfirmShortcut={() => void handleConfirm()}
      isConfirmShortcutDisabled={isSaveDisabled}
      title={t("renameLibrary.title")}
    >
      <ModalSection>
        <div className="relative flex flex-col mb-4">
          <input
            id="library-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t("renameLibrary.placeholder")}
            className="w-full p-4 bg-surface rounded-t-xl text-foreground text-xs placeholder:text-foreground-variant perfect-flat"
            maxLength={MAX_LIBRARY_NAME}
            autoFocus
          />
          <div className="flex justify-end bg-surface-variant p-4 text-xs rounded-b-xl">
            {newName.length.toLocaleString()} / {MAX_LIBRARY_NAME.toLocaleString()}
          </div>
        </div>
      </ModalSection>

      <ModalActions>
        <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose} type="button">
          {t("renameLibrary.cancel")}
        </ModalButton>
        <ModalButton
          variant="secondary"
          className={MODAL_FOOTER_BUTTON_CLASS}
          type="button"
          onClick={() => void handleConfirm()}
          disabled={isSaveDisabled}
        >
          {t("renameLibrary.save")}
        </ModalButton>
      </ModalActions>
    </ModalTemplate>
  );
};
