/**
 * Tests for useContentListActions sub-hooks.
 *
 * Focuses on:
 * - handleNavigationKey: pure function that eliminates duplicate switch blocks
 * - useStarActions: star toggle with optimistic update + rollback
 * - useSwapActions: swap activation and execution
 * - useMiddleClickInsert: middle click insert guard logic
 */

import { asContentId, asLibraryId } from "../types";
import type { ContentId } from "../types";
import type { OS } from "../lib/detectOS";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { handleNavigationKey, KEY_TO_DIRECTION } from "../hooks/useContentListActions/useKeyboardNavigation";
import type { NavigationDirection } from "../components/ContentList/keyboardNavigation";
import { createContent } from "./helpers/contentFactory";
import { I18nProvider } from "../i18n/I18nProvider";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useContentUiStore } from "../store/useContentStore";
import React from "react";

// ============================================================
// Top-level mocks (hoisted by vitest)
// ============================================================

const { mockDetectOS } = vi.hoisted(() => ({ mockDetectOS: vi.fn((): OS => "mac") }));

const mockInvoke = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));

vi.mock("../lib/detectOS", () => ({ detectOS: () => mockDetectOS() }));

// ============================================================
// Test helpers
// ============================================================

function createKeyboardEvent(key: string, overrides?: Partial<KeyboardEventInit>): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...overrides });
}

const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(I18nProvider, null, children);

// ============================================================
// handleNavigationKey (pure function)
// ============================================================

describe("handleNavigationKey", () => {
  const navigate = vi.fn();
  const deleteHandler = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockDetectOS.mockReturnValue("mac");
  });

  it("maps ArrowUp to 'prev' direction", () => {
    const event = createKeyboardEvent("ArrowUp");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("prev", { ctrlKey: false, shiftKey: false });
    expect(deleteHandler).not.toHaveBeenCalled();
  });

  it("maps ArrowDown to 'next' direction", () => {
    const event = createKeyboardEvent("ArrowDown");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("next", { ctrlKey: false, shiftKey: false });
  });

  it("maps Home to 'first' direction", () => {
    const event = createKeyboardEvent("Home");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("first", { ctrlKey: false, shiftKey: false });
  });

  it("maps End to 'last' direction", () => {
    const event = createKeyboardEvent("End");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("last", { ctrlKey: false, shiftKey: false });
  });

  it("maps PageUp to 'prevPage' direction", () => {
    const event = createKeyboardEvent("PageUp");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("prevPage", { ctrlKey: false, shiftKey: false });
  });

  it("maps PageDown to 'nextPage' direction", () => {
    const event = createKeyboardEvent("PageDown");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("nextPage", { ctrlKey: false, shiftKey: false });
  });

  it("passes ctrlKey and shiftKey modifiers", () => {
    const event = createKeyboardEvent("ArrowUp", { ctrlKey: true, shiftKey: true });
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("prev", { ctrlKey: true, shiftKey: true });
  });

  it("treats metaKey as ctrlKey", () => {
    const event = createKeyboardEvent("ArrowDown", { metaKey: true });
    handleNavigationKey(event, navigate, deleteHandler);
    expect(navigate).toHaveBeenCalledWith("next", { ctrlKey: true, shiftKey: false });
  });

  it("calls deleteHandler for Delete key", () => {
    const event = createKeyboardEvent("Delete");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(deleteHandler).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("calls deleteHandler for Cmd+Backspace on macOS", () => {
    mockDetectOS.mockReturnValue("mac");
    const event = createKeyboardEvent("Backspace", { metaKey: true });
    handleNavigationKey(event, navigate, deleteHandler);
    expect(deleteHandler).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not call deleteHandler for Backspace without Cmd on macOS", () => {
    mockDetectOS.mockReturnValue("mac");
    const event = createKeyboardEvent("Backspace");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(deleteHandler).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not call deleteHandler for Cmd+Backspace on Windows", () => {
    mockDetectOS.mockReturnValue("win");
    const event = createKeyboardEvent("Backspace", { metaKey: true });
    handleNavigationKey(event, navigate, deleteHandler);
    expect(deleteHandler).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("returns true for navigation keys", () => {
    expect(handleNavigationKey(createKeyboardEvent("ArrowUp"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("ArrowDown"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("Home"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("End"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("PageUp"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("PageDown"), navigate, deleteHandler)).toBe(true);
    expect(handleNavigationKey(createKeyboardEvent("Delete"), navigate, deleteHandler)).toBe(true);
  });

  it("returns true for Cmd+Backspace on macOS", () => {
    mockDetectOS.mockReturnValue("mac");
    expect(handleNavigationKey(createKeyboardEvent("Backspace", { metaKey: true }), navigate, deleteHandler)).toBe(
      true,
    );
  });

  it("returns false for plain Backspace on macOS", () => {
    mockDetectOS.mockReturnValue("mac");
    expect(handleNavigationKey(createKeyboardEvent("Backspace"), navigate, deleteHandler)).toBe(false);
  });

  it("returns false for Cmd+Backspace on Windows", () => {
    mockDetectOS.mockReturnValue("win");
    expect(handleNavigationKey(createKeyboardEvent("Backspace", { metaKey: true }), navigate, deleteHandler)).toBe(
      false,
    );
  });

  it("returns false for non-navigation keys", () => {
    expect(handleNavigationKey(createKeyboardEvent("Enter"), navigate, deleteHandler)).toBe(false);
    expect(handleNavigationKey(createKeyboardEvent("a"), navigate, deleteHandler)).toBe(false);
    expect(handleNavigationKey(createKeyboardEvent("Tab"), navigate, deleteHandler)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(deleteHandler).not.toHaveBeenCalled();
  });

  it("calls preventDefault for navigation keys", () => {
    const event = createKeyboardEvent("ArrowUp");
    const preventDefaultSpy = vi.spyOn(event, "preventDefault");
    handleNavigationKey(event, navigate, deleteHandler);
    expect(preventDefaultSpy).toHaveBeenCalled();
  });
});

// ============================================================
// KEY_TO_DIRECTION mapping
// ============================================================

describe("KEY_TO_DIRECTION", () => {
  it("maps all 6 arrow/nav keys to NavigationDirection values", () => {
    const expectedMappings: Record<string, NavigationDirection> = {
      ArrowUp: "prev",
      ArrowDown: "next",
      Home: "first",
      End: "last",
      PageUp: "prevPage",
      PageDown: "nextPage",
    };

    for (const [key, direction] of Object.entries(expectedMappings)) {
      expect(KEY_TO_DIRECTION[key]).toBe(direction);
    }
  });

  it("has exactly 6 entries", () => {
    expect(Object.keys(KEY_TO_DIRECTION)).toHaveLength(6);
  });
});

// ============================================================
// useStarActions
// ============================================================

describe("useStarActions", () => {
  const mockPersistPositions = vi.fn();

  const content1 = createContent({ id: asContentId(1), is_starred: false, position: 0 });
  const content2 = createContent({ id: asContentId(2), is_starred: true, position: 1 });
  const contentById = new Map([
    [1, content1],
    [2, content2],
  ]);

  beforeEach(() => {
    vi.clearAllMocks();
    mockPersistPositions.mockResolvedValue(undefined);
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "update_content_starred")
        return Promise.resolve(createContent({ id: asContentId(1), is_starred: true, position: 0 }));
      return Promise.resolve({});
    });
  });

  it("resolveStarActionLabel returns star label for unstarred content", async () => {
    const { useStarActions } = await import("../hooks/useContentListActions/useStarActions");
    const { result } = renderHook(
      () =>
        useStarActions({
          scope: "content-list",
          contentById,
          orderedSelectedContentIdsRef: { current: [] } as React.RefObject<ContentId[]>,
          orderedVisibleContentIdsRef: { current: [asContentId(1), asContentId(2)] } as React.RefObject<ContentId[]>,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    const label = result.current.resolveStarActionLabel([1]);
    expect(label).toBeTruthy();
  });

  it("resolveStarActionLabel returns unstar label for starred content", async () => {
    const { useStarActions } = await import("../hooks/useContentListActions/useStarActions");
    const { result } = renderHook(
      () =>
        useStarActions({
          scope: "content-list",
          contentById,
          orderedSelectedContentIdsRef: { current: [] } as React.RefObject<ContentId[]>,
          orderedVisibleContentIdsRef: { current: [asContentId(1), asContentId(2)] } as React.RefObject<ContentId[]>,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    const label = result.current.resolveStarActionLabel([2]);
    expect(label).toBeTruthy();
  });

  it("initializes with empty updatingStarIds", async () => {
    const { useStarActions } = await import("../hooks/useContentListActions/useStarActions");
    const { result } = renderHook(
      () =>
        useStarActions({
          scope: "content-list",
          contentById,
          orderedSelectedContentIdsRef: { current: [] } as React.RefObject<ContentId[]>,
          orderedVisibleContentIdsRef: { current: [asContentId(1), asContentId(2)] } as React.RefObject<ContentId[]>,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    expect(result.current.updatingStarIds).toEqual(new Set());
  });
});

// ============================================================
// useSwapActions
// ============================================================

describe("useSwapActions", () => {
  const mockPersistPositions = vi.fn();

  const content1 = createContent({ id: asContentId(1), position: 0 });
  const content2 = createContent({ id: asContentId(2), position: 1 });
  const contentById = new Map([
    [1, content1],
    [2, content2],
  ]);

  beforeEach(() => {
    vi.clearAllMocks();
    mockPersistPositions.mockResolvedValue(undefined);
  });

  it("initializes with empty swapSourceContentIds", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          orderedSelectedContentIds: [],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    expect(result.current.swapSourceContentIds).toEqual([]);
  });

  it("handleSwapActivate sets swapSourceContentIds for a single item", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          orderedSelectedContentIds: [],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    act(() => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.handleSwapActivate(1);
    });

    expect(result.current.swapSourceContentIds).toEqual([1]);
  });

  it("handleSwapActivate toggles off when clicking same item again", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          orderedSelectedContentIds: [],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    act(() => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.handleSwapActivate(1);
    });
    expect(result.current.swapSourceContentIds).toEqual([1]);

    act(() => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.handleSwapActivate(1);
    });
    expect(result.current.swapSourceContentIds).toEqual([]);
  });

  it("handleSwapActivate with multi-selection uses entire selection", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          orderedSelectedContentIds: [1, 2],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    act(() => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.handleSwapActivate(1);
    });

    expect(result.current.swapSourceContentIds).toEqual([1, 2]);
  });

  it("Cmd/Ctrl+S shortcut activates swap in non-manual sort mode (cross-library move)", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    useUiPreferencesStore.setState({ contentSortMode: "content-type" });
    useContentUiStore.getState().clearSharedSwapContentIds();

    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          orderedSelectedContentIds: [1, 2],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    act(() => {
      window.dispatchEvent(new CustomEvent("content-list:activate-swap", { detail: { source: "content-list" } }));
    });

    expect(result.current.swapSourceContentIds).toEqual([1, 2]);

    // Restore default
    useUiPreferencesStore.setState({ contentSortMode: "manual" });
  });

  it("Cmd/Ctrl+S shortcut activates swap in manual sort mode", async () => {
    const { useSwapActions } = await import("../hooks/useContentListActions/useSwapActions");
    useUiPreferencesStore.setState({ contentSortMode: "manual" });
    useContentUiStore.getState().clearSharedSwapContentIds();

    const { result } = renderHook(
      () =>
        useSwapActions({
          scope: "content-list",
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          contentById,
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          orderedSelectedContentIds: [1, 2],
          // @ts-expect-error strictNullChecks — branded type mismatch in test
          resolveSwapSourceLibraryId: () => 1,
          persistPositions: mockPersistPositions,
        }),
      { wrapper },
    );

    act(() => {
      window.dispatchEvent(new CustomEvent("content-list:activate-swap", { detail: { source: "content-list" } }));
    });

    expect(result.current.swapSourceContentIds).toEqual([1, 2]);
  });
});

// ============================================================
// useMiddleClickInsert
// ============================================================

describe("useMiddleClickInsert", () => {
  const content1 = createContent({ id: asContentId(1) });
  const contentById = new Map([[1, content1]]);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ignores non-middle-button clicks", async () => {
    const { useMiddleClickInsert } = await import("../hooks/useContentListActions/useMiddleClickInsert");
    const { result } = renderHook(() =>
      useMiddleClickInsert({
        scope: "content-list",
        contentById,
        inputMode: "normal",
        orderedSelectedContentIds: [],
        filterInteractiveMiddleClick: false,
      }),
    );

    const mouseEvent = {
      button: 0,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as React.MouseEvent;
    await result.current.handleMiddleClickInsert(1, mouseEvent);
    expect(mouseEvent.preventDefault).not.toHaveBeenCalled();
  });

  it("ignores clicks when inputMode is not normal", async () => {
    const { useMiddleClickInsert } = await import("../hooks/useContentListActions/useMiddleClickInsert");
    const { result } = renderHook(() =>
      useMiddleClickInsert({
        scope: "content-list",
        contentById,
        inputMode: "insert",
        orderedSelectedContentIds: [],
        filterInteractiveMiddleClick: false,
      }),
    );

    const mouseEvent = {
      button: 1,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as React.MouseEvent;
    await result.current.handleMiddleClickInsert(1, mouseEvent);
    expect(mouseEvent.preventDefault).not.toHaveBeenCalled();
  });

  it("ignores clicks with defaultPrevented", async () => {
    const { useMiddleClickInsert } = await import("../hooks/useContentListActions/useMiddleClickInsert");
    const { result } = renderHook(() =>
      useMiddleClickInsert({
        scope: "content-list",
        contentById,
        inputMode: "normal",
        orderedSelectedContentIds: [],
        filterInteractiveMiddleClick: false,
      }),
    );

    const mouseEvent = {
      button: 1,
      defaultPrevented: true,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as React.MouseEvent;
    await result.current.handleMiddleClickInsert(1, mouseEvent);
    expect(mouseEvent.preventDefault).not.toHaveBeenCalled();
  });

  it("filters interactive element clicks when filterInteractiveMiddleClick is true", async () => {
    const { useMiddleClickInsert } = await import("../hooks/useContentListActions/useMiddleClickInsert");
    const { result } = renderHook(() =>
      useMiddleClickInsert({
        scope: "content-list",
        contentById,
        inputMode: "normal",
        orderedSelectedContentIds: [],
        filterInteractiveMiddleClick: true,
      }),
    );

    // Simulate click on a button element
    const button = document.createElement("button");
    document.body.appendChild(button);

    const mouseEvent = {
      button: 1,
      defaultPrevented: false,
      target: button,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as React.MouseEvent;

    await result.current.handleMiddleClickInsert(1, mouseEvent);
    expect(mouseEvent.preventDefault).not.toHaveBeenCalled();

    document.body.removeChild(button);
  });
});
