/**
 * useComboInsert State Machine Tests
 *
 * Tests complete state transitions for combo insert:
 * - normal → combo-input (via - key)
 * - combo-input → normal (via Enter with selections - direct insert)
 * - combo-input → normal (via Escape or no items)
 * - assemble → combo-input (via + to add more) [legacy - assemble is now transient]
 *
 * Edge cases:
 * - Empty selection handling
 * - Invalid Rapid ID handling
 * - Unbounded buffer length (no digit limit)
 * - Concurrent operation protection
 * - Modal blocking
 */

import { act, renderHook } from "./testUtils";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useComboInsert } from "../hooks/useComboInsert";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useComboStore } from "../store/useComboStore";
import { useModalStore } from "../store/useModalStore";
import type { Content } from "../types";

const mockComboPerformInsertSequence = vi.fn();
const mockResolveTemplateValuesForText = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("../api/tauri", () => ({
  comboPerformInsertSequence: (...args: unknown[]) => mockComboPerformInsertSequence(...args),
}));

vi.mock("../utils/templateInsert", () => ({
  resolveTemplateValuesForText: (...args: unknown[]) => mockResolveTemplateValuesForText(...args),
  EMPTY_TEMPLATE_VALUES: {},
}));

vi.mock("../utils/sound", () => ({
  playSound: (...args: unknown[]) => mockPlaySound(...args),
  getLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    tags: overrides?.tags ?? [],
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

const pressKey = (key: string) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

describe("useComboInsert complete state machine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });
    mockResolveTemplateValuesForText.mockResolvedValue({});

    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: 1, rapid_id: 1, text_value: "Alpha" }),
          createContent({ id: 2, rapid_id: 2, text_value: "Beta" }),
          createContent({ id: 3, rapid_id: 3, text_value: "Gamma" }),
        ]);
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useComboStore.getState().resetComboState();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("normal → combo-input transition", () => {
    it("activates combo mode on minus key press", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      expect(useInputModeStore.getState().inputMode).toBe("combo");
      expect(useComboStore.getState().comboState).toBe("combo-input");
    });

    it("activates combo mode on numpad minus key press", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("Subtract");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");
    });

    it("does not activate combo mode from locate inputMode", () => {
      renderHook(() => useComboInsert());

      act(() => {
        useInputModeStore.getState().setInputMode("locate");
        pressKey("-");
      });

      expect(useComboStore.getState().comboState).toBe("normal");
    });

    it("does not activate combo mode from assemble inputMode", () => {
      renderHook(() => useComboInsert());

      // Directly set to assemble state (simulating prior combo flow)
      act(() => {
        useComboStore.getState().activateComboMode();
        useInputModeStore.getState().setInputMode("combo");
        useComboStore.getState().addSelectedId(1, createContent({ id: 1 }));
        useComboStore.getState().enterAssembleState();
      });

      expect(useComboStore.getState().comboState).toBe("assemble");

      // Try to activate another combo mode
      act(() => {
        pressKey("-");
      });

      // Should remain in assemble, not restart
      expect(useComboStore.getState().comboState).toBe("assemble");
    });

    it("triggers onActivated callback when entering combo mode", () => {
      const onActivated = vi.fn();
      renderHook(() => useComboInsert({ onActivated }));

      act(() => {
        pressKey("-");
      });

      expect(onActivated).toHaveBeenCalledTimes(1);
    });

    it("sets inputMode to combo when entering combo mode", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });
  });

  describe("combo-input state behavior", () => {
    it("accumulates digits into currentIdBuffer", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("1");
      });

      expect(result.current.currentIdBuffer).toBe("1");

      act(() => {
        pressKey("2");
      });

      expect(result.current.currentIdBuffer).toBe("12");
    });

    it("previews a matched content item while its Rapid ID is still being typed", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
      });

      expect(result.current.currentIdBuffer).toBe("1");
      expect(result.current.previewText).toBe("Alpha");
    });

    it("merges confirmed items with the currently matched buffer preview", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
        pressKey("2");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(result.current.currentIdBuffer).toBe("2");
      expect(result.current.previewText).toBe("Alpha Beta");
    });

    it("accepts more than 6 digits without limit", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      // Add 7 digits — no limit enforced
      for (const digit of ["1", "2", "3", "4", "5", "6", "7"]) {
        act(() => {
          pressKey(digit);
        });
      }

      expect(result.current.currentIdBuffer).toBe("1234567");
    });

    it("shows the generic not-found error when flush cannot resolve the current ID", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("9"); // Non-existent ID
      });

      act(() => {
        pressKey("+"); // Flush buffer
      });

      expect(result.current.error).toBe("comboIndicator.notFound");
    });

    it("keeps the invalid ID in the buffer after a failed flush", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("9");
        pressKey("9");
        pressKey("+");
      });

      expect(result.current.comboState).toBe("combo-input");
      expect(result.current.currentIdBuffer).toBe("99");
      expect(result.current.error).toBe("comboIndicator.notFound");
      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });

    it("Backspace edits the invalid ID instead of leaving combo mode", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("9");
        pressKey("9");
        pressKey("+");
      });

      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.comboState).toBe("combo-input");
      expect(result.current.currentIdBuffer).toBe("9");
      expect(result.current.error).toBeNull();
      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });

    it("Backspace trims the invalid trailing ID before touching confirmed selections", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
        pressKey("9");
        pressKey("9");
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(result.current.currentIdBuffer).toBe("99");
      expect(result.current.error).toBe("comboIndicator.notFound");

      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(result.current.currentIdBuffer).toBe("9");
      expect(result.current.error).toBeNull();
      expect(result.current.comboState).toBe("combo-input");
      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });

    it("clears error when user starts typing new digit", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("9");
      });

      act(() => {
        pressKey("+");
      });

      expect(result.current.error).toBe("comboIndicator.notFound");

      act(() => {
        pressKey("1");
      });

      expect(result.current.error).toBeNull();
    });

    it("replaces an invalid Rapid ID buffer when typing a new digit after the error", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("9");
        pressKey("9");
        pressKey("+");
      });

      expect(result.current.currentIdBuffer).toBe("99");
      expect(result.current.error).toBe("comboIndicator.notFound");

      act(() => {
        pressKey("1");
      });

      expect(result.current.currentIdBuffer).toBe("1");
      expect(result.current.error).toBeNull();
      expect(result.current.comboState).toBe("combo-input");
      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });

    it("removes last digit on backspace when buffer not empty", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("2");
      });

      expect(result.current.currentIdBuffer).toBe("12");

      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.currentIdBuffer).toBe("1");
    });

    it("removes last selected ID on backspace when buffer empty", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1]);

      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.selectedIds).toEqual([]);
    });

    it("does not remove last ID when it would leave selection empty but has items", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1]);

      // Backspace should remove the ID
      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.selectedIds).toEqual([]);
      expect(result.current.comboState).toBe("normal");
    });

    it("restores inputMode to normal after Backspace removes the last confirmed item", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      expect(result.current.selectedIds).toEqual([1]);
      expect(useInputModeStore.getState().inputMode).toBe("combo");

      act(() => {
        pressKey("Backspace");
      });

      expect(result.current.selectedIds).toEqual([]);
      expect(result.current.comboState).toBe("normal");
      expect(useInputModeStore.getState().inputMode).toBe("normal");

      act(() => {
        pressKey("-");
      });

      expect(result.current.comboState).toBe("combo-input");
      expect(useInputModeStore.getState().inputMode).toBe("combo");
    });
  });

  describe("combo-input → assemble transition", () => {
    it("enters assemble state on Enter with valid selections", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
        pressKey("2");
      });

      act(() => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("assemble");
    });

    it("shows error when Enter pressed with no selections", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
      });

      // No items added, just press Enter
      act(() => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");
      expect(result.current.error).toBe("comboIndicator.notFound");
    });

    it("flushes buffer and directly inserts when Enter pressed with selections", async () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        // Don't press +, just press Enter - buffer should be flushed and insert triggered
      });

      // Use async act to wait for the async performInsert to complete
      await act(async () => {
        pressKey("Enter");
      });

      // After successful insert, combo state is reset (normal state, cleared selections)
      expect(useComboStore.getState().comboState).toBe("normal");
      // comboItems and selectedIds are cleared after resetComboFlow
      expect(useComboStore.getState().selectedIds).toEqual([]);
    });

    it("keeps interactive correction when Enter cannot resolve the current Rapid ID", async () => {
      const onAssemble = vi.fn();
      renderHook(() => useComboInsert({ onAssemble }));

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
        pressKey("9");
      });

      await act(async () => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");
      expect(useComboStore.getState().selectedIds).toEqual([1]);
      expect(useComboStore.getState().error).toBe("comboIndicator.notFound");
      expect(useInputModeStore.getState().inputMode).toBe("combo");
      expect(mockComboPerformInsertSequence).not.toHaveBeenCalled();
      expect(onAssemble).not.toHaveBeenCalled();
    });

    it("triggers onAssemble callback when entering assemble state", () => {
      const onAssemble = vi.fn();
      renderHook(() => useComboInsert({ onAssemble }));

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      act(() => {
        pressKey("Enter");
      });

      expect(onAssemble).toHaveBeenCalledTimes(1);
    });
  });

  describe("assemble state behavior", () => {
    it("shows preview text with all selected items during brief assemble state", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
        pressKey("2");
      });

      act(() => {
        pressKey("Enter");
      });

      // Preview text should be set during the brief assemble state before insert completes
      // Note: With direct insert, this state is transient
      expect(result.current.previewText).toBe("Alpha Beta");
    });

    // This test is removed because the new flow doesn't allow returning to combo-input from assemble.
    // Enter in combo-input now directly triggers insert, bypassing the assemble preview state.
    // To add more items, user should press Escape to cancel and start fresh.

    it("returns to normal state after successful insert", async () => {
      mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      act(() => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("assemble");

      await act(async () => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("normal");
      expect(useInputModeStore.getState().inputMode).toBe("normal");
    });

    it("keeps assemble state after insert failure for retry", async () => {
      mockComboPerformInsertSequence.mockResolvedValue({
        success: false,
        message: "Insert failed",
        needs_manual_paste: false,
      });

      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      act(() => {
        pressKey("Enter");
      });

      await act(async () => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("assemble");
      expect(useComboStore.getState().error).toBe("Insert failed");
    });
  });

  describe("Escape cancellation", () => {
    it("cancels combo mode and returns to normal on Escape in combo-input", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");

      act(() => {
        pressKey("Escape");
      });

      expect(useComboStore.getState().comboState).toBe("normal");
      expect(useInputModeStore.getState().inputMode).toBe("normal");
    });

    it("cancels combo mode on Escape in assemble state", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      act(() => {
        pressKey("Enter");
      });

      expect(useComboStore.getState().comboState).toBe("assemble");

      act(() => {
        pressKey("Escape");
      });

      expect(useComboStore.getState().comboState).toBe("normal");
    });

    it("triggers onCancelled callback on Escape", () => {
      const onCancelled = vi.fn();
      renderHook(() => useComboInsert({ onCancelled }));

      act(() => {
        pressKey("-");
      });

      act(() => {
        pressKey("Escape");
      });

      expect(onCancelled).toHaveBeenCalledTimes(1);
    });

    it("plays cancel-2.mp3 on Escape in combo-input", () => {
      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
      });

      mockPlaySound.mockClear();

      act(() => {
        pressKey("Escape");
      });

      expect(mockPlaySound).toHaveBeenCalledTimes(1);
      expect(mockPlaySound).toHaveBeenCalledWith(expect.stringContaining("cancel-2.mp3"));
    });
  });

  describe("modal blocking", () => {
    it("does not process keys when modal is open", () => {
      renderHook(() => useComboInsert());

      // Register external dialog (simulating modal open)
      act(() => {
        useModalStore.getState().registerExternalDialog();
      });

      act(() => {
        pressKey("-");
      });

      expect(useComboStore.getState().comboState).toBe("normal");

      act(() => {
        useModalStore.getState().unregisterExternalDialog();
      });
    });

    it("allows keys after modal closes", () => {
      const { rerender } = renderHook(() => useComboInsert());

      act(() => {
        useModalStore.getState().registerExternalDialog();
      });

      act(() => {
        pressKey("-");
      });

      expect(useComboStore.getState().comboState).toBe("normal");

      act(() => {
        useModalStore.getState().unregisterExternalDialog();
      });

      rerender();

      act(() => {
        pressKey("-");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");
    });
  });

  describe("library change handling", () => {
    it("cancels combo mode when selected library changes", () => {
      const { rerender } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
      });

      expect(useComboStore.getState().comboState).toBe("combo-input");

      // Change library
      act(() => {
        useLibraryStore.getState().setSelectedLibraryId(2);
      });

      rerender();

      expect(useComboStore.getState().comboState).toBe("normal");
      expect(useInputModeStore.getState().inputMode).toBe("normal");
    });
  });

  describe("concurrent operation protection", () => {
    it("prevents action while isInserting is true", async () => {
      vi.useFakeTimers();

      mockComboPerformInsertSequence.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return { success: true, message: "ok", needs_manual_paste: false };
      });

      renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("+");
      });

      act(() => {
        pressKey("Enter");
      });

      // Start insert
      await act(async () => {
        pressKey("Enter");
      });

      // Advance timers to allow async operation to start
      act(() => {
        vi.advanceTimersByTime(100);
      });

      // Try to add another item while inserting
      act(() => {
        pressKey("+");
        pressKey("2");
      });

      // Should be blocked - buffer should be empty since operation was in progress
      expect(useComboStore.getState().selectedIds).toHaveLength(1);

      vi.useRealTimers();
    });
  });

  describe("reset on state change to normal", () => {
    it("clears buffer when comboState transitions to normal", () => {
      const { result } = renderHook(() => useComboInsert());

      act(() => {
        pressKey("-");
        pressKey("1");
        pressKey("2");
      });

      expect(result.current.currentIdBuffer).toBe("12");

      // Exit combo mode
      act(() => {
        pressKey("Escape");
      });

      expect(result.current.currentIdBuffer).toBe("");
    });
  });
});
