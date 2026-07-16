import React from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, useModalSuccess } from "./common/ModalTemplate";
import { useI18n } from "../../i18n";
import { playSound } from "../../utils/sound";
import { clearLibraryContents } from "../../api";
import type { LibraryId } from "../../types";

export interface ClearLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  libraryId: LibraryId;
  libraryName: string;
  contentCount: number;
  onSuccess?: () => void;
}

export const ClearLibraryModal: React.FC<ClearLibraryModalProps> = ({
  isOpen,
  onClose,
  libraryId,
  libraryName,
  contentCount,
  onSuccess,
}) => {
  const { t } = useI18n();
  const [isClearing, setIsClearing] = React.useState(false);
  const { markSuccess, successRef } = useModalSuccess();

  const handleClear = async () => {
    setIsClearing(true);
    try {
      await clearLibraryContents(libraryId);
      playSound("/sounds/success-3.mp3");
      markSuccess();
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("[ClearLibraryModal] Failed to clear library contents:", error);
      setIsClearing(false);
    }
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onConfirmShortcut={handleClear}
      isConfirmShortcutDisabled={isClearing}
      title={<span className="text-destructive">{t("clearLibrary.title")}</span>}
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose} disabled={isClearing}>
            {t("clearLibrary.cancel")}
          </ModalButton>
          <ModalButton
            variant="destructive"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleClear}
            disabled={isClearing}
          >
            {isClearing ? t("common.loading") : t("clearLibrary.confirm")}
          </ModalButton>
        </ModalActions>
      }
    >
      <div className="relative flex flex-col mb-4">
        <p className="text-xs text-foreground bg-foreground/20 rounded-t-xl p-4">
          {t("clearLibrary.warning", { name: libraryName, count: contentCount })}
        </p>
        <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">
          {t("deleteLibrary.warnPermanent")}
        </p>
      </div>
    </ModalTemplate>
  );
};
