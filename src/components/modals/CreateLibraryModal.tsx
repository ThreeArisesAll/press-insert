import React, { useState, useEffect } from "react";
import { getClipboardMaxItems } from "../../api";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, ModalFieldGroup } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useI18n } from "../../i18n";
import { MAX_LIBRARY_NAME } from "../../constants/limits";
import { playSound } from "../../utils/sound";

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
  maxFreeLibraries = 1,
}) => {
  const { t } = useI18n();
  const [libraryName, setLibraryName] = useState("");
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clipboardMaxItems, setClipboardMaxItems] = useState<number | null>(null);

  // Check if limit is reached when modal opens
  useEffect(() => {
    if (!isOpen) {
      setLibraryName("");
      setShowUpgradePrompt(false);
      setError(null);
    } else {
      // When opening: if free user and reached library limit, show upgrade prompt
      if (!isProUser && customLibraryCount >= maxFreeLibraries) {
        setShowUpgradePrompt(true);
      } else {
        setShowUpgradePrompt(false);
      }
    }
  }, [isOpen, isProUser, customLibraryCount, maxFreeLibraries]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const maxItems = await getClipboardMaxItems();
        if (!cancelled) {
          setClipboardMaxItems(maxItems);
        }
      } catch (loadError) {
        console.error("Failed to load clipboard max items:", loadError);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleCreate = async () => {
    if (!libraryName.trim() || isCreating) {
      return;
    }

    if (!isProUser && customLibraryCount >= maxFreeLibraries) {
      setShowUpgradePrompt(true);
      return;
    }

    setIsCreating(true);
    setError(null);

    try {
      await onCreateLibrary(libraryName.trim());
      playSound("/sounds/success-3.mp3");
      setLibraryName("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create library");
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpgradeClick = () => {
    onClose();
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      onConfirmShortcut={
        showUpgradePrompt ? handleUpgradeClick : (
          () => {
            void handleCreate();
          }
        )
      }
      isConfirmShortcutDisabled={!showUpgradePrompt && (!libraryName.trim() || isCreating)}
      title={t("createLibrary.title")}
      maxWidth="lg"
    >
      {!showUpgradePrompt ?
        <>
          {/* Description */}
          <ModalSection>
            {/* Input field */}
            <ModalFieldGroup>
              <input
                id="library-name"
                type="text"
                value={libraryName}
                onChange={(e) => {
                  setLibraryName(e.target.value);
                  setError(null);
                }}
                placeholder={t("createLibrary.placeholder")}
                className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat disabled:opacity-40"
                maxLength={MAX_LIBRARY_NAME}
                autoFocus
                disabled={isCreating}
              />
              <div className="flex items-center justify-between">
                <p className="text-xs text-foreground-variant">
                  {!isProUser && (
                    <>
                      {t("createLibrary.limitMessage", {
                        n: maxFreeLibraries,
                        current: customLibraryCount,
                        limit: maxFreeLibraries,
                      })}
                    </>
                  )}
                </p>
                <p className="text-xs text-foreground-variant ml-auto">
                  {t("createLibrary.charCount", { length: libraryName.length, max: MAX_LIBRARY_NAME })}
                </p>
              </div>
            </ModalFieldGroup>

            {/* Error message */}
            {error && <ModalAlert>{error}</ModalAlert>}
          </ModalSection>

          {/* Action buttons */}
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
              variant="secondary"
              className={MODAL_FOOTER_BUTTON_CLASS}
              type="button"
              onClick={() => {
                void handleCreate();
              }}
              disabled={!libraryName.trim() || isCreating}
            >
              {isCreating ?
                <>
                  <svg
                    className="animate-spin h-4 w-4"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  {t("createLibrary.creating")}
                </>
              : t("createLibrary.create")}
            </ModalButton>
          </ModalActions>
        </>
      : <>
          {/* Description for upgrade prompt */}
          <ModalAlert>{t("createLibrary.upgradePrompt")}</ModalAlert>

          {/* Action buttons for upgrade */}
          <ModalActions className="mt-4">
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={onClose}>
              {t("common.close")}
            </ModalButton>
          </ModalActions>
        </>
      }
    </ModalTemplate>
  );
};
