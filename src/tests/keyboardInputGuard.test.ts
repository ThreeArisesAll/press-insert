/**
 * Tests for shouldSkipKeyboardEvent
 *
 * Verifies:
 * - Returns true when a modal is open
 * - Returns true when target is an input/textarea
 * - Returns true when target is contentEditable
 * - Returns false for normal keyboard events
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

  it("returns false for normal keyboard events with no modal open", () => {
    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(false);
  });

  it("returns true when a modal is open", () => {
    useModalStore.getState().openModal("createContent");

    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(true);
  });

  it("returns true when target is an input element", () => {
    const input = document.createElement("input");
    const event = createKeyboardEvent(input);
    expect(shouldSkipKeyboardEvent(event)).toBe(true);
  });

  it("returns true when target is a textarea element", () => {
    const textarea = document.createElement("textarea");
    const event = createKeyboardEvent(textarea);
    expect(shouldSkipKeyboardEvent(event)).toBe(true);
  });

  it("returns true when target is contentEditable", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    const event = createKeyboardEvent(div);
    expect(shouldSkipKeyboardEvent(event)).toBe(true);
  });

  it("returns false when modal is closed after being open", () => {
    useModalStore.getState().openModal("createContent");
    useModalStore.getState().closeAllModals();

    const event = createKeyboardEvent(document.body);
    expect(shouldSkipKeyboardEvent(event)).toBe(false);
  });
});
