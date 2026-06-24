import React, { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import { playSound } from "../../utils/sound";

export interface UserGuideModalProps {
  isOpen: boolean;
  onClose: (hideOnStartup: boolean) => void;
  onCreateLibrary?: () => void;
  defaultHideOnStartup?: boolean;
}

/**
 * UserGuideModal Component
 * User Guide dialog shown on first launch and from the navbar help entry.
 */
export const UserGuideModal: React.FC<UserGuideModalProps> = ({
  isOpen,
  onClose,
  onCreateLibrary,
  defaultHideOnStartup = false,
}) => {
  const { t, messages } = useI18n();
  const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
  const modKey = isMac ? "Cmd" : "Ctrl";
  const [currentStep, setCurrentStep] = useState(0);
  const [hideOnStartup, setHideOnStartup] = useState(defaultHideOnStartup);

  const shortcutItems = messages.userGuide.step5Items.map((item) => ({
    keys: item.keys.replace(/\{mod\}/g, modKey),
    desc: item.desc,
  }));

  const steps = [
    { title: t("userGuide.step1Title"), description: <p>{t("userGuide.step1Desc")}</p> },
    { title: t("userGuide.step2Title"), description: <p>{t("userGuide.step2Desc")}</p> },
    { title: t("userGuide.step3Title"), description: <p>{t("userGuide.step3Desc")}</p> },
    { title: t("userGuide.step4Title"), description: <p>{t("userGuide.step4Desc")}</p> },
    {
      title: t("userGuide.step5Title"),
      description: (
        <ul className="flex flex-col gap-2 text-sm">
          {shortcutItems.map((item, index) => (
            <li key={index} className="grid grid-cols-[auto_1fr] items-baseline gap-x-3">
              <kbd className="px-1.5 py-0.5 bg-surface-variant rounded text-xs text-foreground font-semibold whitespace-nowrap">
                {item.keys}
              </kbd>
              <span className="text-foreground-variant">{item.desc}</span>
            </li>
          ))}
        </ul>
      ),
    },
  ];

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    } else {
      playSound("/sounds/success-3.mp3");
      handleClose();
    }
  };

  const handlePrevious = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const handleClose = () => {
    setCurrentStep(0);
    onClose(hideOnStartup);
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setHideOnStartup(defaultHideOnStartup);
  }, [isOpen, defaultHideOnStartup]);

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={handleClose}
      onConfirmShortcut={handleNext}
      title={steps[currentStep].title}
      titleAlign="center"
      maxWidth="lg"
      className="h-[32rem] max-h-[90vh] overflow-hidden flex flex-col"
      bodyClassName="flex-1 min-h-0 flex flex-col"
      closeAriaLabel={t("modalTemplate.close")}
      footer={
        <>
          <ModalActions align="center">
            {currentStep > 0 && (
              <ModalButton onClick={handlePrevious} variant="surface" className={MODAL_FOOTER_BUTTON_CLASS}>
                {t("userGuide.previous")}
              </ModalButton>
            )}
            <ModalButton onClick={handleNext} variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS}>
              {currentStep === steps.length - 1 ? t("userGuide.getStarted") : t("userGuide.next")}
            </ModalButton>
          </ModalActions>

          <label className="flex w-full cursor-pointer items-center justify-center gap-2 select-none text-left text-sm text-foreground-variant mt-4">
            <input
              type="checkbox"
              checked={hideOnStartup}
              onChange={(event) => setHideOnStartup(event.target.checked)}
              className="h-3 w-3 appearance-none rounded-full border-2 border-foreground-variant checked:border-primary checked:bg-primary perfect-flat"
            />
            <span>{t("userGuide.hideOnStartup")}</span>
          </label>
        </>
      }
    >
      {/* Step indicator */}
      <div className="flex shrink-0 justify-center gap-2">
        {steps.map((_, index) => (
          <div
            key={index}
            className={`h-1 rounded-full transition-all duration-200 ${
              index === currentStep ? "w-8 bg-secondary"
              : index < currentStep ? "w-2 bg-secondary"
              : "w-2 bg-surface-variant"
            }`}
          />
        ))}
      </div>

      {/* Description */}
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide pr-1 text-left text-foreground-variant">
        {steps[currentStep].description}
      </div>
    </ModalTemplate>
  );
};
