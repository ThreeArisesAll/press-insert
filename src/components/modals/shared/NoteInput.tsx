import React from "react";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";
import { blurOnEnterKeydown } from "./blurOnEnter";
import { TagsInput } from "./TagsInput";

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
    <TagsInput
      value={value}
      onChange={onChange}
      label={t("contentMedia.textNote")}
      placeholder={t("contentMedia.textNotePlaceholder")}
      warning={warning}
      maxLength={MAX_TEXT_LENGTH}
      autoFocus={autoFocus}
      removeLabel={t("contentMedia.remove")}
      onKeyDown={blurOnEnter ? blurOnEnterKeydown : undefined}
    />
  );
}
