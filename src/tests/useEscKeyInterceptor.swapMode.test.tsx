/**
 * Tests for useEscKeyInterceptor swap mode passthrough behavior
 *
 * Covers the Esc key passthrough when swap mode is active
 * (sharedSwapContentIds.length > 0), added as part of the
 * Esc key not canceling Swap Position activation fix.
 *
 * The test verifies that:
 * - Escape key is NOT intercepted (no stopGlobalKeydownDispatch)
 *   when swap mode is active, allowing ContentList/SearchResultsList
 *   to process the event and cancel swap mode
 * - Escape key IS intercepted normally when swap mode is inactive
 * - Edge cases: text input focus, dropdown focus, disabled interceptor,
 *   multiple content IDs, throttle behavior, mode transitions
 * - Coexistence with other passthrough modes (locate, combo)
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "./testUtils";
import { useEscKeyInterceptor } from "../hooks/useEscKeyInterceptor";
import { useNotificationStore } from "../store/useNotificationStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useComboStore } from "../store/useComboStore";
import { useContentUiStore } from "../store/useContentStore";
import { stopGlobalKeydownDispatch } from "../hooks/useGlobalKeydown";

let globalKeydownHandler: ((event: KeyboardEvent) => void) | null = null;

vi.mock("../hooks/useGlobalKeydown", () => ({
  useGlobalKeydown: (handler: (event: KeyboardEvent) => void) => {
    globalKeydownHandler = handler;
  },
  stopGlobalKeydownDispatch: vi.fn(),
}));

const createMockEscapeEvent = (overrides = {}) =>
  ({
    key: "Escape",
    defaultPrevented: false,
    cancelBubble: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  }) as unknown as KeyboardEvent;

describe("useEscKeyInterceptor swap mode passthrough", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    globalKeydownHandler = null;
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
  });

  // ============================================================
  // Core passthrough behavior
  // ============================================================

  it("does not stop dispatch when swap mode is active with single content id", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when swap mode is active with multiple content ids", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1), asContentId(2), asContentId(3)], sharedSwapSourceLibraryId: asLibraryId(5) });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when swap mode is active with null source library id", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: null });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("stops dispatch when swap mode is not active", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent);
  });

  it("stops dispatch when sharedSwapContentIds is explicitly set to empty array", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent);
  });

  // ============================================================
  // onEscIntercepted callback
  // ============================================================

  it("calls onEscIntercepted callback in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).toHaveBeenCalledTimes(1);
    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("calls onEscIntercepted callback when not in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).toHaveBeenCalledTimes(1);
  });

  // ============================================================
  // Edge cases: activeElement considerations
  // ============================================================

  it("does not prevent default nor stop dispatch when text input is focused in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    input.remove();
  });

  it("does not prevent default nor stop dispatch when textarea is focused in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    textarea.focus();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    textarea.remove();
  });

  it("does not prevent default nor stop dispatch when contenteditable element is focused in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    const div = document.createElement("div");
    div.contentEditable = "true";
    document.body.appendChild(div);
    div.focus();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    div.remove();
  });

  it("does not prevent default nor stop dispatch when inside dropdown in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const inner = document.createElement("div");
    inner.tabIndex = 0;
    dialog.appendChild(inner);
    document.body.appendChild(dialog);
    inner.focus();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    dialog.remove();
  });

  // ============================================================
  // Disabled state
  // ============================================================

  it("does not intercept when disabled even in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ enabled: false, onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
    expect(onEscIntercepted).not.toHaveBeenCalled();
  });

  // ============================================================
  // Throttle behavior
  // ============================================================

  it("throttles rapid Escape presses in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    act(() => {
      globalKeydownHandler!(createMockEscapeEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(1);
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    act(() => {
      globalKeydownHandler!(createMockEscapeEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(101);
    act(() => {
      globalKeydownHandler!(createMockEscapeEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(2);
  });

  // ============================================================
  // Mode transitions
  // ============================================================

  it("transitions correctly from swap mode to normal mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent1 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent1);
    });

    expect(mockEvent1.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(101);

    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });

    const mockEvent2 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent2);
    });

    expect(mockEvent2.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent2);
  });

  it("transitions correctly from normal mode to swap mode", () => {
    renderHook(() => useEscKeyInterceptor());

    const mockEvent1 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent1);
    });

    expect(mockEvent1.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent1);

    vi.advanceTimersByTime(101);

    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });

    const mockEvent2 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent2);
    });

    expect(mockEvent2.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalledWith(mockEvent2);
  });

  it("handles swap mode toggle multiple times correctly", () => {
    renderHook(() => useEscKeyInterceptor());

    // Normal mode → stopped
    const event1 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event1);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event1);

    vi.advanceTimersByTime(101);

    // Swap mode → passthrough
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    const event2 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event2);
    });
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalledWith(event2);

    vi.advanceTimersByTime(101);

    // Back to normal → stopped
    useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
    const event3 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event3);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event3);

    vi.advanceTimersByTime(101);

    // Swap mode again → passthrough
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(42)], sharedSwapSourceLibraryId: asLibraryId(7) });
    const event4 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event4);
    });
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalledWith(event4);
  });

  // ============================================================
  // Coexistence with other passthrough modes
  // ============================================================

  it("does not stop dispatch when both swap mode and locate mode are active", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    useInputModeStore.setState({ isLocateMode: true });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when both swap mode and combo mode are active", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    useComboStore.getState().activateComboMode();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when all three passthrough modes are active", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    useInputModeStore.setState({ isLocateMode: true });
    useComboStore.getState().activateComboMode();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  // ============================================================
  // Non-Escape keys
  // ============================================================

  it("does not intercept non-Escape keys even in swap mode", () => {
    useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1)], sharedSwapSourceLibraryId: asLibraryId(5) });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = { key: "Enter", defaultPrevented: false, cancelBubble: false } as unknown as KeyboardEvent;

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });
});
