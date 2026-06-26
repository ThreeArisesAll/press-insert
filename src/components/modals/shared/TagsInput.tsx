import React from "react";
import { useI18n } from "../../../i18n";

type TagsInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  /** Optional warning message rendered below the input (e.g. truncation warning). */
  warning?: string | null;
  /** Text used by the inline "Remove" affordance. Defaults to the shared "common.remove" key. */
  removeLabel?: string;
};

/**
 * Tags input used by both CreateContentModal and EditContentModal.
 *
 * Centralises the label, the "Remove" affordance, and the truncation warning
 * that were previously duplicated inline once per modal.
 */
export function TagsInput({
  value,
  onChange,
  label,
  placeholder,
  warning,
  removeLabel,
}: TagsInputProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-sm text-foreground">{label}</p>
        {value.trim() ?
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
          >
            {removeLabel ?? t("common.remove")}
          </button>
        : null}
      </div>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="text-xs text-destructive">{warning}</p>}
    </div>
  );
}
