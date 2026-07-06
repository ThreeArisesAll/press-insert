import React, { useMemo } from "react";
import { useI18n } from "../../../i18n";
import { MAX_RAPID_ALIAS_LENGTH } from "../../../constants/limits";
import { validateRapidAlias } from "../../../utils/rapidAliasValidation";
import { TagsInput } from "./TagsInput";
import { blurOnEnterKeydown } from "./blurOnEnter";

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
    <TagsInput
      value={value}
      onChange={onChange}
      label={label}
      placeholder={placeholder}
      warning={warning}
      removeLabel={removeLabel}
      maxLength={MAX_RAPID_ALIAS_LENGTH}
      onKeyDown={blurOnEnterKeydown}
    />
  );
}
