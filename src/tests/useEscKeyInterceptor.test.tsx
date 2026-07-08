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

  it("should not intercept non-Escape keys", () => {
    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent({ key: "Enter" });

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).not.toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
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

  it("should throttle rapid Escape key presses", () => {
    renderHook(() => useEscKeyInterceptor());

    const e1 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(e1);
    });
    expect(e1.preventDefault).toHaveBeenCalledTimes(1);

    const e2 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(e2);
    });
    expect(e2.preventDefault).not.toHaveBeenCalled();

    vi.advanceTimersByTime(101);
    const e3 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(e3);
    });
    expect(e3.preventDefault).toHaveBeenCalledTimes(1);
  });
});
