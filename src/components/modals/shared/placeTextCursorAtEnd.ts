export type TextCursorTarget = HTMLInputElement | HTMLTextAreaElement;

export function placeTextCursorAtEnd(element: TextCursorTarget): void {
  const end = element.value.length;
  element.setSelectionRange(end, end);
}
