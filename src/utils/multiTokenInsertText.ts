/**
 * Join multi-token text parts with the given separator.
 *
 * No boundary checks, no filtering — the separator is inserted verbatim between
 * every pair of parts (empty separator → direct concatenation).
 */
export function joinMultiTokenTextParts(parts: string[], separator = " "): string {
  return parts.join(separator);
}

/**
 * Map a stored separator to its input-box display value.
 *
 * The store keeps `" "` (single space) as the default separator, but showing an
 * invisible space in the input is confusing — map it to `""` so the box looks
 * empty. Any other value is shown as-is.
 */
export function separatorToDisplay(separator: string): string {
  return separator === " " ? "" : separator;
}

/**
 * Normalize an input-box value back to its stored form.
 *
 * Empty input falls back to `" "` (the default space separator) so the store
 * never holds an empty string — which would silently disable joining even when
 * the toggle is on.
 */
export function commitSeparatorInput(value: string): string {
  return value || " ";
}
