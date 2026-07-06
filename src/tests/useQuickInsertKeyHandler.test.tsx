import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useQuickInsertKeyHandler } from "../hooks/useQuickInsertKeyHandler";
import { useComboInsert } from "../hooks/useComboInsert";
import { useInputModeStore } from "../store/useInputModeStore";
import { useComboStore } from "../store/useComboStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { createContent } from "./helpers/contentFactory";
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
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useContentDataStore
        .getState()
        .setContents([
          createContent({
            id: asContentId(1),
            content_type: "file",
            text_value: null,
            file_path: "/tmp/mock-image.png",
          }),
          createContent({ id: asContentId(2), content_type: "text", text_value: "Second item" }),
        ]);
      useContentDataStore.getState().setSelectedContentId(asContentId(1));
      useComboStore.getState().resetComboState();
      useSelectionStore.getState().clearSelection();
    });

    document.body.innerHTML = "";
  });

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

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "combo_perform_insert",
        expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "file" })]) }),
      );
    });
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
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(1), "content-list");
      useContentDataStore.getState().setSelectedContentId(asContentId(1));
    });

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenLastCalledWith("combo_perform_insert", {
        parts: [
          { kind: "text", text: "Second item" },
          { kind: "file", filePath: "/tmp/mock-image.png" },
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

    expect(useInputModeStore.getState().inputMode).toBe("combo");
    expect(useComboStore.getState().comboState).toBe("combo-input");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  // NOTE: combo mode test above will be removed in Task 7 when combo code is deleted.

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
  // Enter (code: "NumpadEnter") trigger quick insert consistently.

  it("triggers quick insert on main keyboard Enter (code: 'Enter')", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }),
    );

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "combo_perform_insert",
        expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "file" })]) }),
      );
    });
  });

  it("triggers quick insert on numpad Enter (code: 'NumpadEnter')", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "NumpadEnter", bubbles: true, cancelable: true }),
    );

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "combo_perform_insert",
        expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "file" })]) }),
      );
    });
  });

  it("skips insert when event.defaultPrevented is true", async () => {
    renderHook(() => useQuickInsertKeyHandler());

    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    // Simulate another handler preventing default
    Object.defineProperty(event, "defaultPrevented", { value: true, writable: false });

    document.body.dispatchEvent(event);

    // Give async handler time to fire — it shouldn't because defaultPrevented skips early
    await Promise.resolve();
    await Promise.resolve();

    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
