export function placeTextCursorAtEnd(element: HTMLInputElement | HTMLTextAreaElement): void {
  element.setSelectionRange(element.value.length, element.value.length);
}
