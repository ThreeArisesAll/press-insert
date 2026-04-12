/**
 * Join combo text parts with natural separators.
 * - Only append spaces when needed between parts.
 * - Never append any punctuation automatically.
 */

interface JoinComboTextPartsOptions {
  autoAppendSpace?: boolean;
}

export function joinComboTextParts(parts: string[], options: JoinComboTextPartsOptions = {}): string {
  const autoAppendSpace = options.autoAppendSpace ?? true;
  let combinedText = '';

  parts.forEach((part) => {
    if (!part) {
      return;
    }

    if (!combinedText) {
      combinedText = part;
      return;
    }

    if (!autoAppendSpace) {
      combinedText += part;
      return;
    }

    if (/^\s/.test(part)) {
      combinedText += part;
      return;
    }

    combinedText = /\s$/.test(combinedText)
      ? `${combinedText}${part}`
      : `${combinedText} ${part}`;
  });

  return combinedText;
}
