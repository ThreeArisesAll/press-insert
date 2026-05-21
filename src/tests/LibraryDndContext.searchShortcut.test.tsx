/**
 * Tests for LibraryDndContext search focus shortcut (Ctrl+F / Command+F)
 *
 * Tests cover:
 * - Ctrl+F triggers search:focus custom event and prevents browser find
 * - Command+F (macOS) triggers search:focus custom event
 * - Other modifier combinations do not trigger the behavior
 * - Non-F keys do not trigger the behavior
 * - Shortcut works in capture phase to prevent browser defaults
 */

import { act, render, cleanup } from "./testUtils";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { LibraryDndContext } from "../components/LibraryDndContext";
import type { Library } from "../types";

const SEARCH_FOCUS_EVENT = "search:focus";

function createMockLibrary(overrides?: Partial<Library>): Library {
  return {
    id: overrides?.id ?? 1,
    name: overrides?.name ?? "Test Library",
    library_type: overrides?.library_type ?? "custom",
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("LibraryDndContext search focus shortcut", () => {
  let originalPlatform: string;
  let dispatchEventSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalPlatform = navigator.platform;
    dispatchEventSpy = vi.spyOn(window, "dispatchEvent");
  });

  afterEach(() => {
    Object.defineProperty(navigator, "platform", { value: originalPlatform, configurable: true });
    cleanup();
    dispatchEventSpy.mockRestore();
  });

  const renderContext = () => {
    const onMoveContent = vi.fn();
    return render(
      <LibraryDndContext libraries={[createMockLibrary()]} onMoveContent={onMoveContent}>
        <div data-testid="children">Test Children</div>
      </LibraryDndContext>,
    );
  };

  const simulateKeyDown = (
    key: string,
    modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {},
  ) => {
    const event = new KeyboardEvent("keydown", {
      key,
      ctrlKey: modifiers.ctrlKey ?? false,
      metaKey: modifiers.metaKey ?? false,
      shiftKey: modifiers.shiftKey ?? false,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    return event;
  };

  describe("Ctrl+F shortcut (Windows/Linux)", () => {
    it("dispatches search:focus event when Ctrl+F is pressed", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { ctrlKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(1);
    });

    it("prevents browser default find behavior with Ctrl+F", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { ctrlKey: true });

      const keydownCalls = dispatchEventSpy.mock.calls.filter((call) => call[0] instanceof KeyboardEvent);
      expect(keydownCalls.length).toBe(1);
      expect((keydownCalls[0][0] as KeyboardEvent).defaultPrevented).toBe(true);
    });

    it("does not dispatch search:focus for Ctrl+E or Ctrl+D", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("e", { ctrlKey: true });
      simulateKeyDown("d", { ctrlKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(0);
    });

    it("does not dispatch search:focus for Ctrl+Shift+F", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { ctrlKey: true, shiftKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(0);
    });

    it("does not dispatch search:focus for Ctrl without F", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("n", { ctrlKey: true });
      simulateKeyDown("a", { ctrlKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(0);
    });
  });

  describe("Command+F shortcut (macOS)", () => {
    it("dispatches search:focus event when Command+F is pressed", () => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { metaKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(1);
    });

    it("prevents browser default find behavior with Command+F", () => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { metaKey: true });

      const keydownCalls = dispatchEventSpy.mock.calls.filter((call) => call[0] instanceof KeyboardEvent);
      expect(keydownCalls.length).toBe(1);
      expect((keydownCalls[0][0] as KeyboardEvent).defaultPrevented).toBe(true);
    });

    it("does not dispatch search:focus for Command+Shift+F", () => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("f", { metaKey: true, shiftKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(0);
    });
  });

  describe("case insensitivity", () => {
    it("handles uppercase F key", () => {
      Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("F", { ctrlKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(1);
    });

    it("handles uppercase Command+F on macOS", () => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

      renderContext();
      dispatchEventSpy.mockClear();

      simulateKeyDown("F", { metaKey: true });

      const searchFocusCalls = dispatchEventSpy.mock.calls.filter(
        (call) => call[0] instanceof CustomEvent && call[0].type === SEARCH_FOCUS_EVENT,
      );
      expect(searchFocusCalls.length).toBe(1);
    });
  });

  describe("event listener cleanup", () => {
    it("removes keydown listener on unmount", () => {
      const removeEventListenerSpy = vi.spyOn(window, "removeEventListener");

      const { unmount } = renderContext();

      unmount();

      const keydownRemovals = removeEventListenerSpy.mock.calls.filter((call) => call[0] === "keydown");
      expect(keydownRemovals.length).toBeGreaterThan(0);
    });
  });

  describe("capture phase handling", () => {
    it("registers listener with capture option to intercept before browser defaults", () => {
      const addEventListenerSpy = vi.spyOn(window, "addEventListener");

      renderContext();

      const captureRegistrations = addEventListenerSpy.mock.calls.filter(
        (call) =>
          call[0] === "keydown" && typeof call[2] === "object" && (call[2] as { capture?: boolean }).capture === true,
      );

      expect(captureRegistrations.length).toBeGreaterThan(0);
    });
  });
});
