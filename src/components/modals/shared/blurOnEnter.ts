import type React from "react";

/**
 * Keydown handler: on Enter (without Ctrl/Cmd), blur the input and move
 * focus back to the enclosing dialog. Prevents form submission while the
 * user is editing a single-line field inside a modal.
 */
export function blurOnEnterKeydown(e: React.KeyboardEvent<HTMLInputElement>): void {
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.blur();
    e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
  }
}
