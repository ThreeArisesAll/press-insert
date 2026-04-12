/**
 * Focus a DOM element by data attribute and value.
 * Uses requestAnimationFrame to ensure the element is rendered.
 *
 * @param dataAttribute - The data attribute name (e.g., 'data-library-item')
 * @param value - The value to match
 */
export function focusDataItem(dataAttribute: string, value: string | number): void {
  requestAnimationFrame(() => {
    const element = document.querySelector(
      `[${dataAttribute}="${value}"]`
    ) as HTMLElement | null;
    element?.focus();
  });
}
