import React, { memo } from "react";
import { useI18n } from "../../../i18n";
import { blurOnEnterKeydown } from "./blurOnEnter";
import { TagsInput } from "./TagsInput";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  warning?: string | null;
  blurOnEnter?: boolean;
  autoFocus?: boolean;
};

export const NoteInput = memo(function NoteInput({
  value,
  onChange,
  warning,
  blurOnEnter = false,
  autoFocus = false,
}: NoteInputProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <TagsInput
      value={value}
      onChange={onChange}
      label={t("contentMedia.textNote")}
      placeholder={t("contentMedia.textNotePlaceholder")}
      warning={warning}
      autoFocus={autoFocus}
      rows={3}
      onKeyDown={blurOnEnter ? blurOnEnterKeydown : undefined}
    />
  );
});
