import React, { memo } from "react";
import { useI18n } from "../../../i18n";

type TagsInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  warning?: string | null;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  autoFocus?: boolean;
};

// ponytail: memo prevents 3 sibling TagsInput instances from re-rendering on every keystroke in the text textarea
export const TagsInput = memo(function TagsInput({
  value,
  onChange,
  label,
  placeholder,
  warning,
  onKeyDown,
  autoFocus,
}: TagsInputProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-xs text-foreground">{label}</p>
        {value.length > 0 ?
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
          >
            {t("common.clear")}
          </button>
        : null}
      </div>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={`mt-2 w-full p-4 bg-surface text-xs text-foreground placeholder:text-foreground-variant perfect-flat ${warning ? "rounded-t-xl" : "rounded-xl"}`}
      />
      {warning && <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{warning}</p>}
    </div>
  );
});
