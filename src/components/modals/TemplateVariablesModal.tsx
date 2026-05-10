import React, { useEffect, useMemo, useRef } from "react";
import ModalTemplate, { ModalActions, ModalButton, ModalFieldGroup } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useModalStore } from "../../store/useModalStore";
import { useTemplateVariablesStore } from "../../store/useTemplateVariablesStore";
import { useI18n } from "../../i18n";

export const TemplateVariablesModal: React.FC = () => {
  const { t } = useI18n();
  const activeDialogMode = useTemplateVariablesStore((state) => state.activeDialogMode);
  const isOpen = useTemplateVariablesStore((state) => state.isOpen);
  const variables = useTemplateVariablesStore((state) => state.variables);
  const values = useTemplateVariablesStore((state) => state.values);
  const error = useTemplateVariablesStore((state) => state.error);
  const setVariableValue = useTemplateVariablesStore((state) => state.setVariableValue);
  const confirm = useTemplateVariablesStore((state) => state.confirm);
  const cancel = useTemplateVariablesStore((state) => state.cancel);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  // Track refs for all inputs to enable keyboard navigation
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const registerExternalDialog = useModalStore((state) => state.registerExternalDialog);
  const unregisterExternalDialog = useModalStore((state) => state.unregisterExternalDialog);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    registerExternalDialog();
    return () => {
      unregisterExternalDialog();
    };
  }, [isOpen, registerExternalDialog, unregisterExternalDialog]);

  useEffect(() => {
    if (!isOpen || !firstInputRef.current) {
      return;
    }
    firstInputRef.current.focus();
    firstInputRef.current.select();
  }, [isOpen]);

  // Reset input refs when variables change
  useEffect(() => {
    inputRefs.current = inputRefs.current.slice(0, variables.length);
  }, [variables.length]);

  // Empty values are now allowed - users can leave variables blank and they'll be replaced with empty strings
  const canSubmit = useMemo(() => {
    if (!isOpen || variables.length === 0) {
      return false;
    }
    // Allow submission even with empty values - empty means empty string replacement
    return variables.every((variable) => variable in values);
  }, [isOpen, values, variables]);

  const handleInputKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // If last field, submit; otherwise move to next field
      if (index === variables.length - 1) {
        confirm();
      } else {
        const nextInput = inputRefs.current[index + 1];
        nextInput?.focus();
      }
    }
  };

  if (activeDialogMode !== "inline") {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={cancel}
      onConfirmShortcut={confirm}
      isConfirmShortcutDisabled={!canSubmit}
      title={t("templateVariables.title")}
      maxWidth="lg"
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={cancel}>
            {t("templateVariables.cancel")}
          </ModalButton>
          <ModalButton variant="secondary" onClick={confirm} disabled={!canSubmit}>
            {t("templateVariables.insert")}
          </ModalButton>
        </ModalActions>
      }
    >
      <p className="text-sm text-foreground-variant">{t("templateVariables.description")}</p>

      {variables.map((variable, index) => (
        <ModalFieldGroup key={variable}>
          <label htmlFor={`template-var-${variable}`} className="text-sm text-foreground-variant">
            {variable}
          </label>
          <input
            ref={(el) => {
              inputRefs.current[index] = el;
              if (index === 0) firstInputRef.current = el;
            }}
            id={`template-var-${variable}`}
            type="text"
            value={values[variable] ?? ""}
            onChange={(event) => setVariableValue(variable, event.target.value)}
            onKeyDown={(e) => handleInputKeyDown(index, e)}
            placeholder={t("templateVariables.valuePlaceholder", { variable })}
            className="w-full p-3 bg-surface rounded-xl !text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            autoComplete="off"
          />
        </ModalFieldGroup>
      ))}

      {error && <ModalAlert>{error}</ModalAlert>}
    </ModalTemplate>
  );
};

export default TemplateVariablesModal;
