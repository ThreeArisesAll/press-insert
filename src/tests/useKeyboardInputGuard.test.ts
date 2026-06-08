/**
 * Tests for useKeyboardInputGuard hook
 *
 * Verifies:
 * - Returns true when a modal is open
 * - Returns true when target is an input/textarea
 * - Returns true when target is contentEditable
 * - Returns false for normal keyboard events
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useKeyboardInputGuard } from "../hooks/useKeyboardInputGuard";
import { useModalStore } from "../store/useModalStore";

function createKeyboardEvent(target: EventTarget | null): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
  // KeyboardEvent.target is read-only; override via Object.defineProperty
  Object.defineProperty(event, "target", { value: target, writable: false });
  return event;
}

describe("useKeyboardInputGuard", () => {
  beforeEach(() => {
    useModalStore.getState().closeAllModals();
  });

  afterEach(() => {
    useModalStore.getState().closeAllModals();
  });

  it("returns false for normal keyboard events with no modal open", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    const event = createKeyboardEvent(document.body);
    expect(result.current(event)).toBe(false);
  });

  it("returns true when a modal is open", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    useModalStore.getState().openModal("createContent");

    const event = createKeyboardEvent(document.body);
    expect(result.current(event)).toBe(true);
  });

  it("returns true when target is an input element", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    const input = document.createElement("input");
    const event = createKeyboardEvent(input);
    expect(result.current(event)).toBe(true);
  });

  it("returns true when target is a textarea element", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    const textarea = document.createElement("textarea");
    const event = createKeyboardEvent(textarea);
    expect(result.current(event)).toBe(true);
  });

  it("returns true when target is contentEditable", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    const div = document.createElement("div");
    div.contentEditable = "true";
    const event = createKeyboardEvent(div);
    expect(result.current(event)).toBe(true);
  });

  it("returns false when modal is closed after being open", () => {
    const { result } = renderHook(() => useKeyboardInputGuard());

    useModalStore.getState().openModal("createContent");
    useModalStore.getState().closeAllModals();

    const event = createKeyboardEvent(document.body);
    expect(result.current(event)).toBe(false);
  });

  it("returns a stable function reference", () => {
    const { result, rerender } = renderHook(() => useKeyboardInputGuard());

    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
