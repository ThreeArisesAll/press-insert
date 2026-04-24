import React, { useEffect, useState } from "react";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";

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
  const [currentStep, setCurrentStep] = useState(0);
  const [hideOnStartup, setHideOnStartup] = useState(defaultHideOnStartup);

  const steps = [
    {
      title: "Organize Content with Libraries",
      description: (
        <div className="space-y-2">
          <p>
            Create libraries by workflow (for example prompts, support replies, and outreach
            scripts) so your frequently used content is easy to find.
          </p>
          <p>
            Each content item has a global Rapid ID, and each library can hold{" "}
            <code className="px-1 rounded bg-surface-variant">text</code>,{" "}
            <code className="px-1 rounded bg-surface-variant">image</code>,{" "}
            <code className="px-1 rounded bg-surface-variant">video</code>, and{" "}
            <code className="px-1 rounded bg-surface-variant">audio</code> items.
          </p>
          <p>Star frequently used items to keep them visible at the top and reduce lookup time.</p>
          <p>Move items between libraries at any time as your workflow evolves.</p>
        </div>
      ),
    },
    {
      title: "Quick Insert Basics",
      description: (
        <div className="space-y-2">
          <p>
            Press <code className="px-1 rounded bg-surface-variant">Insert</code> from any app to
            open Press Insert instantly.
          </p>
          <p>
            Use <code className="px-1 rounded bg-surface-variant">ArrowUp</code> /{" "}
            <code className="px-1 rounded bg-surface-variant">ArrowDown</code> to move selection in
            both the main content list and search/filter results. The selected row auto-scrolls into
            view.
          </p>
          <p>
            Press <code className="px-1 rounded bg-surface-variant">Enter</code> to insert the
            selected item, or <code className="px-1 rounded bg-surface-variant">Middle-Click</code>{" "}
            a row to insert it immediately.
          </p>
          <p>
            If automatic paste is blocked by the target app or system, Press Insert keeps the
            content in your clipboard and prompts you to paste manually.
          </p>
        </div>
      ),
    },
    {
      title: "Quick Insert by Rapid ID",
      description: (
        <div className="space-y-2">
          <p>
            Every item has a global Rapid ID. Type{" "}
            <code className="px-1 rounded bg-surface-variant">0-9</code> (up to 6 digits) to enter
            locate mode and jump to that item without browsing.
          </p>
          <p>
            After a short delay, Press Insert auto-locates the typed ID and highlights the matched
            item. Press <code className="px-1 rounded bg-surface-variant">Enter</code> to insert.
          </p>
          <p>
            If the ID is wrong, use{" "}
            <code className="px-1 rounded bg-surface-variant">Backspace</code> to correct it, keep
            typing to retry, or press{" "}
            <code className="px-1 rounded bg-surface-variant">Escape</code> to cancel.
          </p>
          <p>
            In every insert flow, Press Insert sends the matched text or media payload as-is.
            Whether the current target app accepts text, image, video, or audio is determined by
            that app, not by Press Insert.
          </p>
        </div>
      ),
    },
    {
      title: "Compose with Combo Insert",
      description: (
        <div className="space-y-2">
          <p>
            Press <code className="px-1 rounded bg-surface-variant">-</code> (or numpad{" "}
            <code className="px-1 rounded bg-surface-variant">Subtract</code>) to enter Combo Insert
            mode and build one insertion from multiple items.
          </p>
          <p>
            Type a Rapid ID, then press <code className="px-1 rounded bg-surface-variant">+</code>{" "}
            to confirm it and continue with the next one.
          </p>
          <p>
            Example: in Combo Insert mode, enter{" "}
            <code className="px-1 rounded bg-surface-variant">12+57+309</code>, then press{" "}
            <code className="px-1 rounded bg-surface-variant">Enter</code> to insert all three
            content items in order.
          </p>
          <p>
            Press <code className="px-1 rounded bg-surface-variant">Backspace</code> to delete the
            current typed digits first; when the input buffer is empty, it removes the last
            confirmed item.
          </p>
          <p>
            Combo Insert supports text, image, video, and audio in one sequence. Text spacing
            between items follows the{" "}
            <code className="px-1 rounded bg-surface-variant">Auto-Space</code> setting in Settings
            &gt; Behavior.
          </p>
        </div>
      ),
    },
    {
      title: "Use Direct Insert",
      description: (
        <div className="space-y-2">
          <p>
            In other apps, type tokens such as{" "}
            <code className="px-1 rounded bg-surface-variant">*-12</code> or{" "}
            <code className="px-1 rounded bg-surface-variant">*-12+57+309</code> and press Enter.
          </p>
          <p>
            Press Insert will replace the token with matched content by global Rapid ID. No extra
            toggle is required in Settings.
          </p>
          <p>
            Direct Insert supports text, image, video, and audio, and inserts matched items in
            order.
          </p>
          <p>
            Press Insert does not pre-judge whether the receiving app supports those content types.
            It replaces the token with the matched payloads and lets the receiving app decide what
            it can consume.
          </p>
          <p>
            If matched content includes template variables, Press Insert asks you for values before
            insertion. If lookup fails (for example, an ID is missing), Press Insert shows an error
            notice. For lookup failures tied to the trigger IDs, it also clears the trigger text so
            you can retry quickly.
          </p>
          <p>
            On macOS and other weaker-focus environments, Press Insert may fall back from
            window-level confirmation to application-level confirmation.
          </p>
        </div>
      ),
    },
  ];

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    } else {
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
      maxWidth="md"
      closeAriaLabel="Close"
      footer={
        <>
          <ModalActions align="center">
            {currentStep > 0 && (
              <ModalButton onClick={handlePrevious} variant="surface">
                Previous
              </ModalButton>
            )}
            <ModalButton onClick={handleNext} variant="secondary">
              {currentStep === steps.length - 1 ? "Get Started" : "Next"}
            </ModalButton>
          </ModalActions>

          <label className="flex w-full cursor-pointer items-center justify-center gap-1.5 select-none text-left text-sm text-foreground-variant mt-4">
            <input
              type="checkbox"
              checked={hideOnStartup}
              onChange={(event) => setHideOnStartup(event.target.checked)}
              className="h-3 w-3 appearance-none rounded-full border-2 border-foreground-variant checked:border-foreground-variant checked:bg-primary perfect-flat"
            />
            <span>Don&apos;t show User Guide on next startup</span>
          </label>
        </>
      }
    >
      {/* Step indicator */}
      <div className="flex justify-center gap-2">
        {steps.map((_, index) => (
          <div
            key={index}
            className={`h-1 rounded-full transition-all duration-200 ${
              index === currentStep
                ? "w-8 bg-secondary"
                : index < currentStep
                ? "w-2 bg-secondary"
                : "w-2 bg-surface-variant"
            }`}
          />
        ))}
      </div>

      {/* Description */}
      <div className="text-left text-foreground-variant">{steps[currentStep].description}</div>
    </ModalTemplate>
  );
};
