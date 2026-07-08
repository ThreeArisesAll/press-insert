/**
 * Tests for shouldSkipKeyboardEvent
 *
 * Verifies the modal-open composition only — input/textarea/contentEditable
 * target cases are covered by keyboardTarget.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { shouldSkipKeyboardEvent } from "../utils/keyboardInputGuard";
import { useModalStore } from "../store/useModalStore";

function createKeyboardEvent(target: EventTarget | null): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
  // KeyboardEvent.target is read-only; override via Object.defineProperty
  Object.defineProperty(event, "target", { value: target, writable: false });
  return event;
}

describe("shouldSkipKeyboardEvent", () => {
  beforeEach(() => {
    useModalStore.getState().closeAllModals();
  });

  afterEach(() => {
    useModalStore.getState().closeAllModals();
  });

  it("returns false when no modal is open", () => {
    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(false);
  });

  it("returns true when a modal is open", () => {
    useModalStore.getState().openModal("createContent");

    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(true);
  });

  it("returns false when modal is closed after being open", () => {
    useModalStore.getState().openModal("createContent");
    useModalStore.getState().closeAllModals();

    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(false);
  });
});
