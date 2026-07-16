import React, { memo } from "react";
import { useI18n } from "../../../i18n";
import { TagsInput } from "./TagsInput";

type NoteInputProps = {
  value: string;
  onChange: (value: string) => void;
  warning?: string | null;
  autoFocus?: boolean;
};

export const NoteInput = memo(function NoteInput({
  value,
  onChange,
  warning,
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
    />
  );
});
