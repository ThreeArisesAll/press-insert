import { MAX_RAPID_ALIAS_LENGTH } from "../constants/limits";

/**
 * Allowed characters for Rapid Alias: English letters, digits, hyphens, underscores.
 * Must contain at least one ASCII letter.
 */
const RAPID_ALIAS_CHAR_RE = /^[a-zA-Z0-9_-]+$/;

export type RapidAliasValidation = { isValid: boolean; error: string | null };

/**
 * Validate a Rapid Alias string locally.
 *
 * Rules (mirrors the Rust `validate_rapid_alias`):
 * - Empty / whitespace = valid (clears the alias)
 * - Only `[a-zA-Z0-9_-]`
 * - At least one ASCII letter
 * - Max `MAX_RAPID_ALIAS_LENGTH` characters
 *
 * The uniqueness check is handled by the backend.
 */
export function validateRapidAlias(value: string): RapidAliasValidation {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { isValid: true, error: null };
  }

  if (!RAPID_ALIAS_CHAR_RE.test(trimmed)) {
    return { isValid: false, error: "invalidChars" };
  }

  if (!/[a-zA-Z]/.test(trimmed)) {
    return { isValid: false, error: "noLetter" };
  }

  if (trimmed.length > MAX_RAPID_ALIAS_LENGTH) {
    return { isValid: false, error: "tooLong" };
  }

  return { isValid: true, error: null };
}
