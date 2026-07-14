export function joinMultiTokenTextParts(parts: string[], autoAppendSpace = true): string {
  return parts.filter(Boolean).reduce((acc, part) => {
    if (!acc) return part;
    return autoAppendSpace && !/^\s/.test(part) && !/\s$/.test(acc) ? `${acc} ${part}` : acc + part;
  }, "");
}
