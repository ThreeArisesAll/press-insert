import React, { memo } from "react";
import { useI18n } from "../../../i18n";

type TagsInputProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  warning?: string | null;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
  autoFocus?: boolean;
  rows?: number;
  blockNewlines?: boolean;
};

const BASE_CLASS =
  "mt-2 block w-full p-4 bg-surface text-xs text-foreground placeholder:text-foreground-variant resize-none overflow-y-auto scrollbar-hide perfect-flat";

// ponytail: memo prevents 3 sibling TagsInput instances from re-rendering on every keystroke in the text textarea
// ponytail: <textarea> instead of <input> — avoids O(n) single-line-model value management on large text
export const TagsInput = memo(function TagsInput({
  value,
  onChange,
  label,
  placeholder,
  warning,
  onKeyDown,
  autoFocus,
  rows = 1,
  blockNewlines = false,
}: TagsInputProps): React.JSX.Element {
  const { t } = useI18n();
  const handleChange =
    blockNewlines ?
      (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value.replace(/\n/g, ""))
    : (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value);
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
      <textarea
        value={value}
        onChange={handleChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        rows={rows}
        className={`${BASE_CLASS} ${warning ? "rounded-t-xl" : "rounded-xl"}`}
      />
      {warning && <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{warning}</p>}
    </div>
  );
});
