import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useQuickInsertKeyHandler } from "../hooks/useQuickInsertKeyHandler";
import { useComboInsert } from "../hooks/useComboInsert";
import { useAppStore } from "../store/useAppStore";
import { useComboStore } from "../store/useComboStore";
import { useContentStore } from "../store/useContentStore";
import { useSelectionStore } from "../store/useSelectionStore";
import type { Content } from "../types";

const mockInvoke = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("../utils/sound", () => ({
  playSound: (...args: unknown[]) => mockPlaySound(...args),
  getLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

describe("useQuickInsertKeyHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockImplementation((command) => {
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }

      return Promise.resolve({ success: true, message: "ok", needs_manual_paste: false });
    });

    act(() => {
      useAppStore.getState().setInputMode("normal");
      useAppStore.getState().setInputBuffer("");
      useAppStore
        .getState()
        .setContents([
          createContent({ id: 1, content_type: "image", text_value: null, image_path: "/tmp/mock-image.png" }),
          createContent({ id: 2, content_type: "text", text_value: "Second item" }),
        ]);
      useContentStore.getState().setSelectedContentId(1);
      useComboStore.getState().resetComboState();
      useSelectionStore.getState().clearSelection();
    });

    document.body.innerHTML = "";
  });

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

  it("ignores Enter when focused target is editable", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    textarea.focus();

    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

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
    dialogBody.focus();

    dialogBody.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("triggers quick insert on Enter in normal context", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await Promise.resolve();

    expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
  });

  it("forwards manual paste results to the onInserted callback", async () => {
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

  it("uses ordered multi-select insert when more than one content item is selected", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    act(() => {
      useSelectionStore.getState().toggleWithCtrl(2, "content-list");
      useSelectionStore.getState().toggleWithCtrl(1, "content-list");
      useContentStore.getState().setSelectedContentId(1);
    });

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenLastCalledWith("combo_perform_insert", {
        parts: [
          { kind: "text", text: "Second item" },
          { kind: "image", imagePath: "/tmp/mock-image.png" },
        ],
      });
    });
  });

  it("does not insert the selected item when Enter is pressed immediately after combo activation", async () => {
    renderHook(() => {
      useComboInsert();
      useQuickInsertKeyHandler();
    });

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    await Promise.resolve();

    expect(useAppStore.getState().inputMode).toBe("combo");
    expect(useComboStore.getState().comboState).toBe("combo-input");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("plays success-2.mp3 on successful quick insert", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    mockPlaySound.mockClear();

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalled();
    });

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(expect.stringContaining("success-2.mp3"));
  });

  it("does not play success sound when insert fails", async () => {
    mockInvoke.mockResolvedValue({ success: false, message: "Insert failed", needs_manual_paste: false });

    renderHook(() => useQuickInsertKeyHandler());

    mockPlaySound.mockClear();

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalled();
    });

    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  // ============================================================================
  // Enter Key Code Variant Tests
  // ============================================================================
  // These tests verify both main keyboard Enter (code: "Enter") and numpad
  // Enter (code: "NumpadEnter") trigger quick insert consistently. The fix for
  // the inconsistent behavior was in LibraryDndContext.tsx (removing Enter from
  // KeyboardSensor start codes), not in this handler, but these tests lock
  // in the invariant that both Enter variants work.

  it("triggers quick insert on main keyboard Enter (code: 'Enter')", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }),
    );

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    });
  });

  it("triggers quick insert on numpad Enter (code: 'NumpadEnter')", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "NumpadEnter", bubbles: true, cancelable: true }),
    );

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", { contentId: 1 });
    });
  });

  it("skips insert when event.defaultPrevented is true (e.g., DnD KeyboardSensor intercepted)", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    // Simulate another handler (e.g., @dnd-kit KeyboardSensor) preventing default
    Object.defineProperty(event, "defaultPrevented", { value: true, writable: false });

    document.body.dispatchEvent(event);

    // Give async handler time to fire — it shouldn't because defaultPrevented skips early
    await Promise.resolve();
    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
