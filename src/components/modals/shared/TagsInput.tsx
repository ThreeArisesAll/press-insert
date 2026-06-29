import React from "react";
import { useI18n } from "../../../i18n";

type TagsInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  warning?: string | null;
  removeLabel?: string;
};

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
    <div>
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
        className="mt-2 w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="mt-4 text-xs text-destructive bg-destructive/20 rounded-xl p-4">{warning}</p>}
    </div>
  );
}
