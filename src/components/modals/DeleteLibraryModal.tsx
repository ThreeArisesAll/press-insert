import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, ModalFieldGroup } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useI18n } from "../../i18n";
import { playSound } from "../../utils/sound";

export interface DeleteLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleteLibrary: (libraryId: string) => void;
  libraryId: string;
  libraryName: string;
  isClipboardHistory?: boolean;
  contentCount?: number;
}

export const DeleteLibraryModal: React.FC<DeleteLibraryModalProps> = ({
  isOpen,
  onClose,
  onDeleteLibrary,
  libraryId,
  libraryName,
  isClipboardHistory = false,
  contentCount = 0,
}) => {
  const { t } = useI18n();
  const [confirmName, setConfirmName] = useState("");

  useEffect(() => {
    setConfirmName("");
  }, [isOpen]);

  const handleDelete = () => {
    if (isClipboardHistory) {
      onClose();
      return;
    }

    if (confirmName === libraryName) {
      onDeleteLibrary(libraryId);
      playSound("/sounds/success-3.mp3");
      onClose();
    }
  };

  const canDelete = confirmName === libraryName && !isClipboardHistory;

  // For clipboard history: show warning dialog instead
  if (isClipboardHistory) {
    return (
      <ModalTemplate
        isOpen={isOpen}
        onClose={onClose}
        onConfirmShortcut={onClose}
        title={t("deleteLibrary.cannotDeleteTitle")}
        footer={
          <ModalActions>
            <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose}>
              {t("deleteLibrary.ok")}
            </ModalButton>
          </ModalActions>
        }
      >
        <p className="text-sm text-foreground-variant">{t("deleteLibrary.clipboardMsg")}</p>
      </ModalTemplate>
    );
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      onConfirmShortcut={handleDelete}
      isConfirmShortcutDisabled={!canDelete}
      title={<span className="text-destructive">{t("deleteLibrary.title")}</span>}
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose}>
            {t("deleteLibrary.cancel")}
          </ModalButton>
          <ModalButton
            variant="destructive"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleDelete}
            disabled={!canDelete}
          >
            {t("deleteLibrary.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      {/* Description */}
      <p className="text-sm text-foreground-variant">
        {t("deleteLibrary.warning", { name: libraryName, n: contentCount })}
      </p>

      <ModalSection>
        {/* Input field */}
        <ModalFieldGroup>
          <label htmlFor="confirm-name" className="block text-sm font-semibold text-foreground">
            {t("deleteLibrary.confirmPrompt")}
          </label>
          <input
            id="confirm-name"
            type="text"
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={`${libraryName}`}
            className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            autoFocus
          />
        </ModalFieldGroup>

        {/* Warning box */}
        <ModalAlert>{t("deleteLibrary.warnPermanent")}</ModalAlert>
      </ModalSection>
    </ModalTemplate>
  );
};
