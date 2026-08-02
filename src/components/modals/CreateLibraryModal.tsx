import React, { useState, useEffect } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useI18n } from "../../i18n";
import { MAX_LIBRARY_NAME } from "../../constants/limits";
import { playSound } from "../../utils/sound";
import { errorMessage } from "../../utils/errors";
import { Spinner } from "../Icon";

export interface CreateLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateLibrary: (name: string) => void | Promise<void>;
  customLibraryCount?: number;
  isProUser?: boolean;
  maxFreeLibraries?: number;
}

export const CreateLibraryModal: React.FC<CreateLibraryModalProps> = ({
  isOpen,
  onClose,
  onCreateLibrary,
  customLibraryCount = 0,
  isProUser = false,
  maxFreeLibraries = 2,
}) => {
  const { t } = useI18n();
  const [libraryName, setLibraryName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { markSuccess, successRef } = useModalSuccess();
  const showLimitAlert = !isProUser && customLibraryCount >= maxFreeLibraries;

  useEffect(() => {
    if (!isOpen) {
      setLibraryName("");
      setError(null);
      setIsCreating(false);
    }
  }, [isOpen]);

  const handleCreate = async () => {
    if (!libraryName.trim() || isCreating) {
      return;
    }

    setIsCreating(true);
    setError(null);

    try {
      await onCreateLibrary(libraryName.trim());
      playSound("/sounds/success-3.mp3");
      markSuccess();
      setLibraryName("");
      onClose();
    } catch (err) {
      setError(errorMessage(err) || "Failed to create library");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      successRef={successRef}
      onConfirmShortcut={showLimitAlert ? onClose : () => void handleCreate()}
      isConfirmShortcutDisabled={!showLimitAlert && (!libraryName.trim() || isCreating)}
      title={t("createLibrary.title")}
    >
      {!showLimitAlert ?
        <>
          <ModalSection>
            <div className="relative flex flex-col mb-4">
              <input
                id="library-name"
                type="text"
                value={libraryName}
                onChange={(e) => {
                  setLibraryName(e.target.value);
                  setError(null);
                }}
                placeholder={t("createLibrary.placeholder")}
                className="w-full p-4 bg-surface rounded-t-xl text-foreground text-xs placeholder:text-foreground-variant perfect-flat disabled:opacity-40"
                maxLength={MAX_LIBRARY_NAME}
                autoFocus
                disabled={isCreating}
              />
              <div
                className={`flex items-center justify-between bg-surface-variant p-4 text-xs ${error ? "rounded-none" : "rounded-b-xl"}`}
              >
                <p className="text-foreground">
                  {!isProUser &&
                    t("createLibrary.limitMessage", {
                      n: maxFreeLibraries,
                      current: customLibraryCount,
                      limit: maxFreeLibraries,
                    })}
                </p>
                <p className="text-foreground ml-auto">
                  {libraryName.length.toLocaleString()} / {MAX_LIBRARY_NAME.toLocaleString()}
                </p>
              </div>
              {error && <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{error}</p>}
            </div>
          </ModalSection>

          <ModalActions className="mt-4">
            <ModalButton
              variant="surface"
              className={MODAL_FOOTER_BUTTON_CLASS}
              onClick={onClose}
              type="button"
              disabled={isCreating}
            >
              {t("createLibrary.cancel")}
            </ModalButton>
            <ModalButton
              id="desktop-e2e-create-library-submit"
              variant="secondary"
              className={MODAL_FOOTER_BUTTON_CLASS}
              type="button"
              onClick={() => void handleCreate()}
              disabled={!libraryName.trim() || isCreating}
            >
              {isCreating ?
                <>
                  <Spinner className="h-4 w-4 animate-spin" />
                  {t("createLibrary.creating")}
                </>
              : t("createLibrary.create")}
            </ModalButton>
          </ModalActions>
        </>
      : <>
          <ModalAlert>{t("createLibrary.upgradePrompt")}</ModalAlert>

          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose}>
              {t("common.close")}
            </ModalButton>
          </ModalActions>
        </>
      }
    </ModalTemplate>
  );
};
