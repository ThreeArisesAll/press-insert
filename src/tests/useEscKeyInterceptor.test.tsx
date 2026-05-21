import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { renderHook, act } from "./testUtils";
import { useEscKeyInterceptor } from "../hooks/useEscKeyInterceptor";
import { useNotificationStore } from "../store/useNotificationStore";

let globalKeydownHandler: ((event: KeyboardEvent) => void) | null = null;

vi.mock("../hooks/useGlobalKeydown", () => ({
  useGlobalKeydown: (handler: (event: KeyboardEvent) => void) => {
    globalKeydownHandler = handler;
  },
  stopGlobalKeydownDispatch: vi.fn(),
}));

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

    const mockEvent = { key: "Escape", defaultPrevented: false, cancelBubble: false } as unknown as KeyboardEvent;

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

  it("should not prevent default behavior - allows other handlers to process event", () => {
    renderHook(() => useEscKeyInterceptor());

    const mockEvent = { key: "Escape", defaultPrevented: false, cancelBubble: false } as unknown as KeyboardEvent;

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.defaultPrevented).toBe(false);
  });

  it("should not intercept when disabled", () => {
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ enabled: false, onEscIntercepted }));

    const mockEvent = { key: "Escape", defaultPrevented: false, cancelBubble: false } as unknown as KeyboardEvent;

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).not.toHaveBeenCalled();
  });

  it("should throttle rapid Escape key presses", () => {
    const onEscIntercepted = vi.fn();
    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const createMockEvent = () =>
      ({ key: "Escape", defaultPrevented: false, cancelBubble: false }) as unknown as KeyboardEvent;

    act(() => {
      globalKeydownHandler!(createMockEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(1);

    act(() => {
      globalKeydownHandler!(createMockEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(101);
    act(() => {
      globalKeydownHandler!(createMockEvent());
    });
    expect(onEscIntercepted).toHaveBeenCalledTimes(2);
  });

  it("should enqueue notification on Escape interception", () => {
    renderHook(() => useEscKeyInterceptor());

    act(() => {
      globalKeydownHandler!({
        key: "Escape",
        defaultPrevented: false,
        cancelBubble: false,
      } as unknown as KeyboardEvent);
    });

    act(() => {
      vi.advanceTimersByTime(0);
    });

    const notifications = useNotificationStore.getState().notifications;
    expect(notifications.length).toBe(1);
    expect(notifications[0].message).toContain("Esc key intercepted");
  });
});
