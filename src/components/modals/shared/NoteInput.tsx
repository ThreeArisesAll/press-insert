import React from "react";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";
import { blurOnEnterKeydown } from "./blurOnEnter";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  warning?: string | null;
  blurOnEnter?: boolean;
  autoFocus?: boolean;
};

export function NoteInput({
  value,
  onChange,
  warning,
  blurOnEnter = true,
  autoFocus = false,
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
        onKeyDown={blurOnEnter ? blurOnEnterKeydown : undefined}
        placeholder={t("contentMedia.textNotePlaceholder")}
        autoFocus={autoFocus}
        maxLength={MAX_TEXT_LENGTH}
        className="w-full p-4 mt-2 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="mt-4 text-xs text-destructive bg-destructive/20 rounded-xl p-4">{warning}</p>}
    </div>
  );
}
