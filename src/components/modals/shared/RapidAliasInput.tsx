import React, { useMemo } from "react";
import { useI18n } from "../../../i18n";
import { MAX_RAPID_ALIAS_LENGTH } from "../../../constants/limits";
import { validateRapidAlias } from "../../../utils/rapidAliasValidation";

type RapidAliasInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  removeLabel?: string;
};

export function RapidAliasInput({
  value,
  onChange,
  label,
  placeholder,
  removeLabel,
}: RapidAliasInputProps): React.JSX.Element {
  const { t } = useI18n();

  const { error } = useMemo(() => validateRapidAlias(value), [value]);

  const warning =
    error ?
      error === "invalidChars" ? t("rapidAlias.errorInvalidChars")
      : error === "noLetter" ? t("rapidAlias.errorNoLetter")
      : t("rapidAlias.errorTooLong", { maxLength: MAX_RAPID_ALIAS_LENGTH })
    : null;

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
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            (e.target as HTMLInputElement).blur();
            (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
          }
        }}
        placeholder={placeholder}
        maxLength={MAX_RAPID_ALIAS_LENGTH}
        className="mt-2 w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="mt-4 text-xs text-destructive bg-destructive/20 rounded-xl p-4">{warning}</p>}
    </div>
  );
}
