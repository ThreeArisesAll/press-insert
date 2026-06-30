import React, { useEffect, useMemo, useRef } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useTemplateVariablesStore } from "../../store/useTemplateVariablesStore";
import { useI18n } from "../../i18n";
import { useExternalDialogRegistration } from "../../hooks/useExternalDialogRegistration";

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
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useExternalDialogRegistration(isOpen);

  useEffect(() => {
    if (!isOpen || !firstInputRef.current) {
      return;
    }
    firstInputRef.current.focus();
    firstInputRef.current.select();
  }, [isOpen]);

  useEffect(() => {
    inputRefs.current = inputRefs.current.slice(0, variables.length);
  }, [variables.length]);

  const canSubmit = useMemo(() => {
    if (!isOpen || variables.length === 0) {
      return false;
    }
    return variables.every((variable) => variable in values);
  }, [isOpen, values, variables]);

  const handleInputKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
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
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={cancel}>
            {t("templateVariables.cancel")}
          </ModalButton>
          <ModalButton
            variant="secondary"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={confirm}
            disabled={!canSubmit}
          >
            {t("templateVariables.insert")}
          </ModalButton>
        </ModalActions>
      }
    >
      <p className="text-sm text-foreground-variant">{t("templateVariables.description")}</p>

      <div className="bg-surface rounded-xl p-4 perfect-flat">
        <div className="space-y-4">
          {variables.map((variable, index) => (
            <div key={variable} className="space-y-2">
              <label htmlFor={`template-var-${variable}`} className="text-sm text-foreground">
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
                className="w-full p-3 bg-background rounded-lg !text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
                autoComplete="off"
              />
            </div>
          ))}
        </div>
      </div>

      {error && <ModalAlert>{error}</ModalAlert>}
    </ModalTemplate>
  );
};

export default TemplateVariablesModal;
