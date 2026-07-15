import { MAX_RAPID_ALIAS_LENGTH } from "../constants/limits";

const RAPID_ALIAS_CHAR_RE = /^[a-zA-Z0-9_-]+$/;

type RapidAliasValidation = { isValid: boolean; error: "invalidChars" | "noLetter" | "tooLong" | null };

export function validateRapidAlias(value: string): RapidAliasValidation {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { isValid: true, error: null };
  }

  if (trimmed.length > MAX_RAPID_ALIAS_LENGTH) {
    return { isValid: false, error: "tooLong" };
  }

  if (!RAPID_ALIAS_CHAR_RE.test(trimmed)) {
    return { isValid: false, error: "invalidChars" };
  }

  if (!/[a-zA-Z]/.test(trimmed)) {
    return { isValid: false, error: "noLetter" };
  }

  return { isValid: true, error: null };
}
