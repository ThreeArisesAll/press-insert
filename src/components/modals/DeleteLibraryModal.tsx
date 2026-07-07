import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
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
  const { markSuccess, successRef } = useModalSuccess();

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
      markSuccess();
      onClose();
    }
  };

  const canDelete = confirmName === libraryName && !isClipboardHistory;

  if (isClipboardHistory) {
    return (
      <ModalTemplate
        isOpen={isOpen}
        onClose={onClose}
        successRef={successRef}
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
        <p className="text-xs text-foreground bg-foreground/20 rounded-xl p-4">{t("deleteLibrary.clipboardMsg")}</p>
      </ModalTemplate>
    );
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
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
      <p className="text-xs text-foreground bg-foreground/20 rounded-xl p-4">
        {t("deleteLibrary.warning", { name: libraryName, n: contentCount })} {t("deleteLibrary.confirmPrompt")}
      </p>

      <ModalSection>
        <ModalSection>
          <input
            id="confirm-name"
            type="text"
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={`${libraryName}`}
            className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            autoFocus
          />
        </ModalSection>

        <ModalAlert>{t("deleteLibrary.warnPermanent")}</ModalAlert>
      </ModalSection>
    </ModalTemplate>
  );
};
