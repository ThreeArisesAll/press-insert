import type React from "react";

export function blurOnEnterKeydown(e: React.KeyboardEvent<HTMLInputElement>): void {
  if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    e.currentTarget.blur();
    e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
  }
}
