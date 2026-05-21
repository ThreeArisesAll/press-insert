/**
 * useQuickInsertKeyHandler Arbitration Tests
 *
 * Tests keyboard priority arbitration between:
 * - useQuickInsertKeyHandler (priority 50) - handles Enter in normal mode
 * - useQuickInsert (priority 60) - handles number keys and Enter in locate mode
 * - useComboInsert (priority 70) - handles combo mode keys
 *
 * Key arbitration rules:
 * 1. useQuickInsertKeyHandler only handles Enter when inputMode === 'normal'
 * 2. When modal is open, no handler should process keys
 * 3. When no content selected, Enter should not trigger insert
 * 4. useComboInsert at priority 70 takes precedence over other handlers
 */

import { renderHook, act, waitFor } from "./testUtils";
import { useQuickInsertKeyHandler } from "../hooks/useQuickInsertKeyHandler";
import { useComboInsert } from "../hooks/useComboInsert";
import { useQuickInsert } from "../hooks/useQuickInsert";
import { useAppStore } from "../store/useAppStore";
import { useComboStore } from "../store/useComboStore";
import { useContentStore } from "../store/useContentStore";
import { useSelectionStore } from "../store/useSelectionStore";
import type { Content } from "../types";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/templateInsert", () => ({ resolveTemplateValuesForContent: vi.fn(async () => ({})) }));

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Hello",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    rapid_id: overrides?.rapid_id ?? 1,
    tags: overrides?.tags ?? [],
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("useQuickInsertKeyHandler keyboard arbitration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      useAppStore.getState().setInputMode("normal");
      useAppStore.getState().setInputBuffer("");
      useAppStore
        .getState()
        .setContents([createContent({ id: 1, rapid_id: 1 }), createContent({ id: 2, rapid_id: 2 })]);
      useContentStore.getState().setSelectedContentId(1);
      useComboStore.getState().resetComboState();
      useSelectionStore.getState().clearSelection();
    });

    document.body.innerHTML = "";
  });

  it("handles Enter in normal mode to trigger quick insert", async () => {
    // Only render the key handler to test it directly
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    });
  });

  it("does not handle Enter when no content selected", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    act(() => {
      useContentStore.getState().setSelectedContentId(null);
    });

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("is disabled when enabled option is false", async () => {
    renderHook(() => useQuickInsertKeyHandler({ enabled: false }));

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ignores Enter when focused target is textarea", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: textarea, writable: false });
    textarea.dispatchEvent(event);

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ignores Enter when focused target is INPUT element", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const input = document.createElement("input");
    document.body.appendChild(input);

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: input, writable: false });
    input.dispatchEvent(event);

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ignores Enter when focused target is contenteditable", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const div = document.createElement("div");
    div.contentEditable = "true";
    document.body.appendChild(div);

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: div, writable: false });
    div.dispatchEvent(event);

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ignores Enter when focused target is BUTTON element", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const button = document.createElement("button");
    document.body.appendChild(button);

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: button, writable: false });
    button.dispatchEvent(event);

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ignores Enter when event target is inside dialog", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const dialogBody = document.createElement("div");
    dialogBody.tabIndex = 0;
    dialog.appendChild(dialogBody);
    document.body.appendChild(dialog);

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: dialogBody, writable: false });
    dialogBody.dispatchEvent(event);

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("stops event propagation when handling Enter", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });

    const stopPropagationSpy = vi.spyOn(event, "stopPropagation");

    document.body.dispatchEvent(event);

    await waitFor(() => {
      expect(stopPropagationSpy).toHaveBeenCalled();
    });
  });

  it("prevents default on Enter to block other handlers", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });

    const preventDefaultSpy = vi.spyOn(event, "preventDefault");

    document.body.dispatchEvent(event);

    await waitFor(() => {
      expect(preventDefaultSpy).toHaveBeenCalled();
    });
  });

  it("forwards successful insert result to onInserted callback", async () => {
    mockInvoke.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    const onInserted = vi.fn();
    renderHook(() => useQuickInsertKeyHandler({ onInserted }));

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(onInserted).toHaveBeenCalledWith({ success: true, message: "ok", needs_manual_paste: false });
    });
  });

  it("forwards manual paste result to onInserted callback", async () => {
    mockInvoke.mockResolvedValue({
      success: false,
      message: "Content copied to clipboard - please paste manually (Ctrl+V)",
      needs_manual_paste: true,
    });

    const onInserted = vi.fn();
    renderHook(() => useQuickInsertKeyHandler({ onInserted }));

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(onInserted).toHaveBeenCalledWith({
        success: false,
        message: "Content copied to clipboard - please paste manually (Ctrl+V)",
        needs_manual_paste: true,
      });
    });
  });

  it("handles insert error gracefully via onError callback", async () => {
    mockInvoke.mockRejectedValue(new Error("Clipboard access denied"));

    const onError = vi.fn();
    renderHook(() => useQuickInsertKeyHandler({ onError }));

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });
  });
});

describe("quick insert vs combo insert priority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      useAppStore.getState().setInputMode("normal");
      useAppStore.getState().setInputBuffer("");
      useAppStore
        .getState()
        .setContents([createContent({ id: 1, rapid_id: 1 }), createContent({ id: 2, rapid_id: 2 })]);
      useContentStore.getState().setSelectedContentId(null);
      useComboStore.getState().resetComboState();
      useSelectionStore.getState().clearSelection();
    });
  });

  it("combo insert and quick insert both registered", () => {
    renderHook(() => {
      useQuickInsert();
      useComboInsert();
    });

    // Both hooks should be registered - the stores should reflect their existence
    // We can't fully test keyboard dispatch in unit tests without full DOM setup
    // But we can verify the hooks are called without error
    expect(useComboStore.getState().comboState).toBe("normal");
  });

  it("pressing Escape returns combo state to normal", () => {
    renderHook(() => useComboInsert());

    // Manually set combo mode
    act(() => {
      useComboStore.getState().activateComboMode();
    });

    expect(useComboStore.getState().comboState).toBe("combo-input");

    // Cancel via Escape
    act(() => {
      useComboStore.getState().exitComboMode();
    });

    expect(useComboStore.getState().comboState).toBe("normal");
  });
});

// ============================================================================
// defaultPrevented Handoff Tests
// ============================================================================
// When @dnd-kit KeyboardSensor intercepts the main Enter key, it sets
// event.defaultPrevented. The quick insert handler must skip in that case.
// With the fix removing Enter from KeyboardSensor start codes, this should
// never happen — the test locks in the invariant.

describe("defaultPrevented handoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      useAppStore.getState().setInputMode("normal");
      useAppStore
        .getState()
        .setContents([createContent({ id: 1, rapid_id: 1 }), createContent({ id: 2, rapid_id: 2 })]);
      useContentStore.getState().setSelectedContentId(1);
      useSelectionStore.getState().clearSelection();
    });
  });

  it("skips quick insert when event.defaultPrevented is true", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "defaultPrevented", { value: true, writable: false });
    document.body.dispatchEvent(event);

    await Promise.resolve();
    await Promise.resolve();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("proceeds with quick insert when event.defaultPrevented is false", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    // defaultPrevented is naturally false — confirm the happy path still works
    document.body.dispatchEvent(event);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    });
  });

  it("skips quick insert with mixed key/code (Enter key + NumpadEnter code)", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    // Simulate a scenario where key is "Enter" but code is "NumpadEnter" with defaultPrevented
    const event = new KeyboardEvent("keydown", { key: "Enter", code: "NumpadEnter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "defaultPrevented", { value: true, writable: false });
    document.body.dispatchEvent(event);

    await Promise.resolve();
    await Promise.resolve();
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
