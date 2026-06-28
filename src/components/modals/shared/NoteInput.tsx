import React from "react";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  warning?: string | null;
  blurOnEnter?: boolean;
};

export function NoteInput({
  value,
  onChange,
  placeholder,
  warning,
  blurOnEnter = true,
}: NoteInputProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-sm text-foreground">{t("contentMedia.textNote")}</p>
        {value.trim() ?
          <button
            type="button"
            onClick={() => onChange("")}
            className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
          >
            {t("contentMedia.remove")}
          </button>
        : null}
      </div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={
          blurOnEnter ?
            (e) => {
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                e.stopPropagation();
                (e.target as HTMLInputElement).blur();
                (e.target as HTMLInputElement).closest<HTMLElement>('[role="dialog"]')?.focus();
              }
            }
          : undefined
        }
        placeholder={placeholder ?? t("contentMedia.textNotePlaceholder")}
        maxLength={MAX_TEXT_LENGTH}
        className="w-full p-4 mt-2 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="mt-4 text-xs text-destructive bg-destructive/20 rounded-xl p-4">{warning}</p>}
    </div>
  );
}
