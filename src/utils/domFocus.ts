export function focusDataItem(dataAttribute: string, value: string | number): void {
  requestAnimationFrame(() => {
    const element = document.querySelector(`[${dataAttribute}="${value}"]`) as HTMLElement | null;
    element?.focus();
  });
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(", ");

export function blurAllFocusableElements(container: HTMLElement): void {
  const focusableElements = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  focusableElements.forEach((element) => {
    if (document.activeElement === element) {
      element.blur();
    }
  });
}
