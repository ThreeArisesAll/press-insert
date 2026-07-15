import React, { useEffect, useRef } from "react";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton } from "./common/ModalTemplate";
import { useTemplateVariablesStore } from "../../store/useTemplateVariablesStore";
import { useI18n } from "../../i18n";
import { useExternalDialogRegistration } from "../../hooks/useExternalDialogRegistration";

export const TemplateVariablesModal: React.FC = () => {
  const { t } = useI18n();
  const isOpen = useTemplateVariablesStore((state) => state.isOpen);
  const variables = useTemplateVariablesStore((state) => state.variables);
  const values = useTemplateVariablesStore((state) => state.values);
  const setVariableValue = useTemplateVariablesStore((state) => state.setVariableValue);
  const confirm = useTemplateVariablesStore((state) => state.confirm);
  const cancel = useTemplateVariablesStore((state) => state.cancel);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useExternalDialogRegistration(isOpen);

  // ponytail: no canSubmit guard — createDialogValues pre-populates every variable
  // at open and setVariableValue never removes keys, so values are always complete.
  useEffect(() => {
    if (isOpen) inputRefs.current[0]?.select();
  }, [isOpen]);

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

  if (!isOpen) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={cancel}
      onConfirmShortcut={confirm}
      title={t("templateVariables.title")}
      maxWidth="lg"
      footer={
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={cancel}>
            {t("templateVariables.cancel")}
          </ModalButton>
          <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={confirm}>
            {t("templateVariables.insert")}
          </ModalButton>
        </ModalActions>
      }
    >
      <p className="text-xs text-foreground-variant">{t("templateVariables.description")}</p>

      <div className="bg-surface rounded-xl p-4 perfect-flat">
        <div className="space-y-4">
          {variables.map((variable, index) => (
            <div key={variable} className="space-y-2">
              <label htmlFor={`template-var-${variable}`} className="text-xs text-foreground">
                {variable}
              </label>
              <input
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                id={`template-var-${variable}`}
                type="text"
                data-modal-autofocus={index === 0 || undefined}
                value={values[variable] ?? ""}
                onChange={(event) => setVariableValue(variable, event.target.value)}
                onKeyDown={(e) => handleInputKeyDown(index, e)}
                placeholder={t("templateVariables.valuePlaceholder", { variable })}
                className="w-full p-3 bg-background rounded-lg !text-foreground text-xs placeholder:text-foreground-variant perfect-flat"
                autoComplete="off"
              />
            </div>
          ))}
        </div>
      </div>
    </ModalTemplate>
  );
};

export default TemplateVariablesModal;
