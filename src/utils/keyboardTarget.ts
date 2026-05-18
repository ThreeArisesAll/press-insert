export interface KeyboardTargetOptions {
  blockedTags?: string[];
  blockIfInsideDialog?: boolean;
}

const DEFAULT_BLOCKED_TAGS = ["INPUT", "TEXTAREA"];

/**
 * Whether global shortcuts should ignore the current keyboard event target.
 */
export function shouldIgnoreKeyboardTarget(
  target: EventTarget | null,
  options: KeyboardTargetOptions = {},
): boolean {
  const element = target instanceof HTMLElement ? target : null;
  if (!element) {
    return false;
  }

  const blockedTags = new Set(
    (options.blockedTags ?? DEFAULT_BLOCKED_TAGS).map((tag) => tag.toUpperCase()),
  );

  if (blockedTags.has(element.tagName.toUpperCase())) {
    return true;
  }

  if (element.isContentEditable) {
    return true;
  }

  if (options.blockIfInsideDialog) {
    return element.closest('[role="dialog"]') !== null;
  }

  return false;
}
