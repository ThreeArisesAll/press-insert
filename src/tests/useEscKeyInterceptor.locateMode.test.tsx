import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "./testUtils";
import { useEscKeyInterceptor } from "../hooks/useEscKeyInterceptor";
import { useNotificationStore } from "../store/useNotificationStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useComboStore } from "../store/useComboStore";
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

describe("useEscKeyInterceptor locate mode passthrough", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    globalKeydownHandler = null;
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
  });

  afterEach(() => {
    vi.useRealTimers();
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
  });

  it("does not stop dispatch when in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("stops dispatch when not in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: false });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent);
  });

  it("calls onEscIntercepted callback in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });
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

  it("calls onEscIntercepted callback when not in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: false });
    const onEscIntercepted = vi.fn();

    renderHook(() => useEscKeyInterceptor({ onEscIntercepted }));

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(onEscIntercepted).toHaveBeenCalledTimes(1);
  });

  it("does not prevent default when text input is focused in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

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

  it("does not prevent default when textarea is focused in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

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

  it("does not prevent default when contenteditable element is focused in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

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

  it("does not prevent default when inside dropdown in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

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

  it("does not intercept when disabled even in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });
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

  it("throttles rapid Escape presses in locate mode", () => {
    useInputModeStore.setState({ isLocateMode: true });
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

  it("transitions correctly from locate mode to normal mode", () => {
    useInputModeStore.setState({ isLocateMode: true });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent1 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent1);
    });

    expect(mockEvent1.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(101);

    useInputModeStore.setState({ isLocateMode: false });

    const mockEvent2 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent2);
    });

    expect(mockEvent2.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent2);
  });

  it("handles locate mode toggle multiple times correctly", () => {
    renderHook(() => useEscKeyInterceptor());

    const event1 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event1);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event1);

    vi.advanceTimersByTime(101);

    useInputModeStore.setState({ isLocateMode: true });

    const event2 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event2);
    });
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalledWith(event2);

    vi.advanceTimersByTime(101);

    useInputModeStore.setState({ isLocateMode: false });

    const event3 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event3);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event3);
  });
});

describe("useEscKeyInterceptor combo mode passthrough", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    globalKeydownHandler = null;
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
  });

  afterEach(() => {
    vi.useRealTimers();
    useNotificationStore.getState().clear();
    useInputModeStore.setState({ isLocateMode: false });
    useComboStore.getState().resetComboState();
  });

  it("does not stop dispatch when in combo-input state", () => {
    useComboStore.getState().activateComboMode();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when in assemble state", () => {
    useComboStore.getState().activateComboMode();
    useComboStore
      .getState()
      .addSelectedId(1, {
        id: asContentId(1),
        rapid_id: asContentId(1),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Test",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        position: 0,
        is_starred: false,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    useComboStore
      .getState()
      .enterAssembleState({
        text: "Test",
        templateText: "Test",
        contentIds: [1],
        parts: [{ kind: "text", text: "Test" }],
      });

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("does not stop dispatch when in insert state", () => {
    useComboStore.getState().activateComboMode();
    useComboStore
      .getState()
      .addSelectedId(1, {
        id: asContentId(1),
        rapid_id: asContentId(1),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Test",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        position: 0,
        is_starred: false,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    useComboStore
      .getState()
      .enterAssembleState({
        text: "Test",
        templateText: "Test",
        contentIds: [1],
        parts: [{ kind: "text", text: "Test" }],
      });
    useComboStore.getState().enterInsertState();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();
  });

  it("calls onEscIntercepted callback in combo-input state", () => {
    useComboStore.getState().activateComboMode();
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

  it("stops dispatch when combo state is normal", () => {
    renderHook(() => useEscKeyInterceptor());

    const mockEvent = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent);
    });

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent);
  });

  it("transitions correctly from combo mode to normal mode", () => {
    useComboStore.getState().activateComboMode();

    renderHook(() => useEscKeyInterceptor());

    const mockEvent1 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent1);
    });

    expect(mockEvent1.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(101);

    useComboStore.getState().resetComboState();

    const mockEvent2 = createMockEscapeEvent();

    act(() => {
      globalKeydownHandler!(mockEvent2);
    });

    expect(mockEvent2.preventDefault).toHaveBeenCalled();
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(mockEvent2);
  });

  it("handles combo mode toggle multiple times correctly", () => {
    renderHook(() => useEscKeyInterceptor());

    const event1 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event1);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event1);

    vi.advanceTimersByTime(101);

    useComboStore.getState().activateComboMode();

    const event2 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event2);
    });
    expect(stopGlobalKeydownDispatch).not.toHaveBeenCalledWith(event2);

    vi.advanceTimersByTime(101);

    useComboStore.getState().resetComboState();

    const event3 = createMockEscapeEvent();
    act(() => {
      globalKeydownHandler!(event3);
    });
    expect(stopGlobalKeydownDispatch).toHaveBeenCalledWith(event3);
  });

  it("does not prevent default when text input is focused in combo mode", () => {
    useComboStore.getState().activateComboMode();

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

  it("does not prevent default when inside dropdown in combo mode", () => {
    useComboStore.getState().activateComboMode();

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

  it("does not intercept when disabled even in combo mode", () => {
    useComboStore.getState().activateComboMode();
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

  it("throttles rapid Escape presses in combo mode", () => {
    useComboStore.getState().activateComboMode();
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
});
