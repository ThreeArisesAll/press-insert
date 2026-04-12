import React, { useEffect, useMemo, useRef } from 'react';
import ModalTemplate, { ModalActions, ModalButton, ModalFieldGroup } from './ModalTemplate';
import { useModalStore } from '../../store/useModalStore';
import { useTemplateVariablesStore } from '../../store/useTemplateVariablesStore';

export const TemplateVariablesModal: React.FC = () => {
  const activeDialogMode = useTemplateVariablesStore((state) => state.activeDialogMode);
  const isOpen = useTemplateVariablesStore((state) => state.isOpen);
  const variables = useTemplateVariablesStore((state) => state.variables);
  const values = useTemplateVariablesStore((state) => state.values);
  const error = useTemplateVariablesStore((state) => state.error);
  const setVariableValue = useTemplateVariablesStore((state) => state.setVariableValue);
  const confirm = useTemplateVariablesStore((state) => state.confirm);
  const cancel = useTemplateVariablesStore((state) => state.cancel);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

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

  const canSubmit = useMemo(() => {
    if (!isOpen || variables.length === 0) {
      return false;
    }
    return variables.every((variable) => (values[variable] ?? '').trim().length > 0);
  }, [isOpen, values, variables]);

  if (activeDialogMode !== 'inline') {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={cancel}
      onConfirmShortcut={confirm}
      isConfirmShortcutDisabled={!canSubmit}
      title="Fill Template Variables"
      maxWidth="lg"
      footer={(
        <ModalActions>
          <ModalButton variant="surface" onClick={cancel}>
            Cancel
          </ModalButton>
          <ModalButton variant="secondary" onClick={confirm} disabled={!canSubmit}>
            Insert
          </ModalButton>
        </ModalActions>
      )}
    >
      <p className="text-sm text-foreground-variant">
        Provide values for all variables before insertion.
      </p>

      {variables.map((variable, index) => (
        <ModalFieldGroup key={variable}>
          <label htmlFor={`template-var-${variable}`} className="text-sm text-foreground-variant">
            {variable}
          </label>
          <input
            ref={index === 0 ? firstInputRef : null}
            id={`template-var-${variable}`}
            type="text"
            value={values[variable] ?? ''}
            onChange={(event) => setVariableValue(variable, event.target.value)}
            placeholder={`Enter value for ${variable}`}
            className="w-full p-3 bg-surface rounded-xl !text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            autoComplete="off"
          />
        </ModalFieldGroup>
      ))}

      {error && (
        <p className="text-sm font-semibold text-destructive" role="alert">
          {error}
        </p>
      )}
    </ModalTemplate>
  );
};

export default TemplateVariablesModal;
