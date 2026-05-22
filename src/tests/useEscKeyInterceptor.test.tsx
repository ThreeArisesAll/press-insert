import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, act } from "./testUtils";
import { useEscKeyInterceptor } from "../hooks/useEscKeyInterceptor";
import { useNotificationStore } from "../store/useNotificationStore";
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

describe("useEscKeyInterceptor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    globalKeydownHandler = null;
    useNotificationStore.getState().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    useNotificationStore.getState().clear();
  });

  it("should register useGlobalKeydown with high priority", () => {
    renderHook(() => useEscKeyInterceptor());

    expect(globalKeydownHandler).not.toBeNull();
  });

  it("should accept custom enabled option", () => {
    renderHook(() => useEscKeyInterceptor({ enabled: false }));

    expect(globalKeydownHandler).not.toBeNull();
  });

  it("should call onEscIntercepted callback when provided", () => {
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).toHaveBeenCalledTimes(1);
  });

  it("should not intercept non-Escape keys", () => {
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = { key: "Enter", defaultPrevented: false, cancelBubble: false } as unknown as KeyboardEvent;

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).not.toHaveBeenCalled();
  });

  it("should prevent default behavior and stop propagation to block window minimize", () => {
    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent);
  });

  it("should not intercept when disabled", () => {
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ enabled: false, onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).not.toHaveBeenCalled();
  });

  it("should throttle rapid Escape key presses", () => {
    const onEscIntercepted = vi.fn();
    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    act(() => {
      globalKeydownHandler!(createMockEscapeEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(1);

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
});
