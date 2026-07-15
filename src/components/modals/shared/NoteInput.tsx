import React, { memo } from "react";
import { useI18n } from "../../../i18n";
import { blurOnEnterKeydown } from "./blurOnEnter";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  warning?: string | null;
  blurOnEnter?: boolean;
  autoFocus?: boolean;
};

const BASE_CLASS =
  "w-full resize-none overflow-y-auto bg-surface p-4 text-xs text-foreground placeholder:text-foreground-variant scrollbar-hide perfect-flat";

// ponytail: <textarea> instead of <input> — avoids the O(n) single-line-model
// value management that makes <input type="text"> stutter on large notes.
export const NoteInput = memo(function NoteInput({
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
        <p className="text-xs text-foreground">{t("contentMedia.textNote")}</p>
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
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={blurOnEnter ? blurOnEnterKeydown : undefined}
        placeholder={t("contentMedia.textNotePlaceholder")}
        autoFocus={autoFocus}
        rows={2}
        className={`mt-2 ${BASE_CLASS} ${warning ? "rounded-t-xl" : "rounded-xl"}`}
      />
      {warning && <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{warning}</p>}
    </div>
  );
});
