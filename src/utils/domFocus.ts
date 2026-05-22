/**
 * Focus a DOM element by data attribute and value.
 * Uses requestAnimationFrame to ensure the element is rendered.
 *
 * @param dataAttribute - The data attribute name (e.g., 'data-library-item')
 * @param value - The value to match
 */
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

/**
 * Blur all focusable elements within a container.
 * Used when closing menus to ensure no focus remains on menu elements,
 * which can cause keyboard navigation anomalies.
 *
 * @param container - The container element to blur all focusable elements within
 */
export function blurAllFocusableElements(container: HTMLElement): void {
  const focusableElements = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  focusableElements.forEach((element) => {
    if (document.activeElement === element) {
      element.blur();
    }
  });
}
