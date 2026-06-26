import React from "react";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Optional warning message rendered below the input (e.g. truncation warning). */
  warning?: string | null;
  /** When true, blurs on Enter and returns focus to the parent dialog. */
  blurOnEnter?: boolean;
};

/**
 * Inline note input used by both CreateContentModal and EditContentModal for
 * every content type that supports a note (text / image / video / audio / url).
 *
 * Centralises the label, the "Remove" affordance, the truncation warning, and
 * the Enter-to-blur keyboard handling that were previously duplicated inline
 * 4 times per modal (8 total).
 */
export function NoteInput({
  value,
  onChange,
  placeholder,
  warning,
  blurOnEnter = true,
}: NoteInputProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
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
        className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
      />
      {warning && <p className="text-xs text-destructive">{warning}</p>}
    </div>
  );
}
