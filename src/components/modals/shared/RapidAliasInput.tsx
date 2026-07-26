import React, { memo } from "react";
import { useI18n } from "../../../i18n";
import { MAX_RAPID_ALIAS_LENGTH } from "../../../constants/limits";
import { validateRapidAlias } from "../../../utils/rapidAliasValidation";
import { TagsInput } from "./TagsInput";
import { blurOnEnterKeydown } from "./blurOnEnter";

type RapidAliasInputProps = {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
};

// ponytail: memo skips validateRapidAlias regex when typing in unrelated textareas
export const RapidAliasInput = memo(function RapidAliasInput({
  id,
  value,
  onChange,
  label,
  placeholder,
}: RapidAliasInputProps): React.JSX.Element {
  const { t } = useI18n();

  const { error } = validateRapidAlias(value);

  const warning =
    error ?
      error === "invalidChars" ? t("rapidAlias.errorInvalidChars")
      : error === "noLetter" ? t("rapidAlias.errorNoLetter")
      : t("rapidAlias.errorTooLong", { maxLength: MAX_RAPID_ALIAS_LENGTH })
    : null;

  return (
    <TagsInput
      id={id}
      value={value}
      onChange={onChange}
      label={label}
      placeholder={placeholder}
      warning={warning}
      blockNewlines
      onKeyDown={blurOnEnterKeydown}
    />
  );
});
