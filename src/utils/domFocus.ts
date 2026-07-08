// ponytail: activeElement is singular — no need to query all focusables then loop;
// contains() also covers focusable types the old curated selector list missed.
export function blurAllFocusableElements(container: HTMLElement): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && container.contains(active)) {
    active.blur();
  }
}
