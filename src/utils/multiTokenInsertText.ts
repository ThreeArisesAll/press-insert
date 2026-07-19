/**
 * Join multi-token text parts with the given separator.
 *
 * No boundary checks, no filtering — the separator is inserted verbatim between
 * every pair of parts (empty separator → direct concatenation).
 */
export function joinMultiTokenTextParts(parts: string[], separator = " "): string {
  return parts.join(separator);
}
