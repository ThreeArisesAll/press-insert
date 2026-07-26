import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";
import { playSound } from "../../utils/sound";

export interface DeleteLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleteLibrary: (libraryId: string) => void | Promise<void>;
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
  const [isDeleting, setIsDeleting] = useState(false);
  const { markSuccess, successRef } = useModalSuccess();

  useEffect(() => {
    setConfirmName("");
    setIsDeleting(false);
  }, [isOpen]);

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

  // ponytail: handleDelete/canDelete placed after clipboard-history early return —
  // unreachable in that path, no need to compute them there.
  const handleDelete = async () => {
    if (confirmName === libraryName && !isDeleting) {
      setIsDeleting(true);
      try {
        await onDeleteLibrary(libraryId);
      } catch {
        setIsDeleting(false);
        return;
      }
      playSound("/sounds/success-3.mp3");
      markSuccess();
      onClose();
    }
  };

  const canDelete = confirmName === libraryName && !isDeleting;

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onConfirmShortcut={() => void handleDelete()}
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
            onClick={() => void handleDelete()}
            disabled={!canDelete}
          >
            {t("deleteLibrary.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="relative flex flex-col mb-4">
          <p className="text-xs text-foreground bg-foreground/20 rounded-t-xl p-4">
            {t("deleteLibrary.warning", { name: libraryName, n: contentCount })} {t("deleteLibrary.confirmPrompt")}
          </p>
          <input
            id="confirm-name"
            type="text"
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={`${libraryName}`}
            className="w-full p-4 bg-surface text-foreground text-xs placeholder:text-foreground-variant perfect-flat"
            autoFocus
          />
          <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">
            {t("deleteLibrary.warnPermanent")}
          </p>
        </div>
      </ModalSection>
    </ModalTemplate>
  );
};
