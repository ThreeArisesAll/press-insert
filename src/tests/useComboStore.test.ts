import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Content } from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useComboStore } from "../store/useComboStore";

const mockComboPerformInsertSequence = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("../api/tauri", () => ({
  comboPerformInsertSequence: (...args: unknown[]) => mockComboPerformInsertSequence(...args),
}));

vi.mock("../utils/sound", () => ({
  playSound: (...args: unknown[]) => mockPlaySound(...args),
  getLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Hello",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

describe("useComboStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    act(() => {
      useUiPreferencesStore.getState().setAutoAppendComboSpace(true);
      useComboStore.getState().resetComboState();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows validation error when entering assemble state without selection", () => {
    act(() => {
      useComboStore.getState().enterAssembleState();
    });

    const state = useComboStore.getState();
    expect(state.comboState).toBe("normal");
    expect(state.error).toBe("comboIndicator.notFound");
  });

  it("builds combo result with image parts included", () => {
    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, content_type: "text", text_value: "A" }));
      store.addSelectedId(
        2,
        createContent({ id: 2, content_type: "image", text_value: null, image_path: "/tmp/image.png" }),
      );
      store.enterAssembleState();
    });

    const state = useComboStore.getState();
    expect(state.comboState).toBe("assemble");
    expect(state.comboResult).toEqual({
      text: "A[Image]",
      templateText: "A",
      contentIds: [1, 2],
      parts: [
        { kind: "text", text: "A" },
        { kind: "image", imagePath: "/tmp/image.png" },
      ],
    });
    expect(state.error).toBeNull();
  });

  it("adds spaces between text items without appending punctuation", () => {
    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, content_type: "text", text_value: "Alpha" }));
      store.addSelectedId(2, createContent({ id: 2, content_type: "text", text_value: "Beta" }));
      store.enterAssembleState();
    });

    const state = useComboStore.getState();
    expect(state.comboResult?.text).toBe("Alpha Beta");
  });

  it("keeps source punctuation and uses space separator", () => {
    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, content_type: "text", text_value: "Alpha!" }));
      store.addSelectedId(2, createContent({ id: 2, content_type: "text", text_value: "Beta" }));
      store.enterAssembleState();
    });

    const state = useComboStore.getState();
    expect(state.comboResult?.text).toBe("Alpha! Beta");
  });

  it("does not inject spaces when Auto-Space in Combo Insert Mode is disabled", () => {
    act(() => {
      useUiPreferencesStore.getState().setAutoAppendComboSpace(false);
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, content_type: "text", text_value: "Alpha" }));
      store.addSelectedId(2, createContent({ id: 2, content_type: "text", text_value: "Beta" }));
      store.enterAssembleState();
    });

    const state = useComboStore.getState();
    expect(state.comboResult?.text).toBe("AlphaBeta");
  });

  it("returns to normal state when the last selected id is removed", () => {
    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1 }));
      store.removeSelectedId(1);
    });

    const state = useComboStore.getState();
    expect(state.selectedIds).toEqual([]);
    expect(state.comboItems).toEqual([]);
    expect(state.comboState).toBe("normal");
  });

  it("resets combo flow after successful insert", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, text_value: "Hello" }));
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    const state = useComboStore.getState();
    expect(mockComboPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Hello" }], {});
    expect(state.comboState).toBe("normal");
    expect(state.selectedIds).toEqual([]);
    expect(state.comboItems).toEqual([]);
    expect(state.comboResult).toBeNull();
    expect(state.error).toBeNull();
  });

  it("plays success-2.mp3 on successful combo insert", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, text_value: "Hello" }));
      store.enterAssembleState();
    });

    mockPlaySound.mockClear();

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(expect.stringContaining("success-2.mp3"));
  });

  it("does not play success sound when combo insert fails", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({
      success: false,
      message: "Insert operation failed",
      needs_manual_paste: false,
    });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, text_value: "Retry me" }));
      store.enterAssembleState();
    });

    mockPlaySound.mockClear();

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("keeps manual paste message temporarily when backend requests manual paste", async () => {
    vi.useFakeTimers();
    mockComboPerformInsertSequence.mockResolvedValue({
      success: false,
      message: "Content copied to clipboard - please paste manually (Ctrl+V)",
      needs_manual_paste: true,
    });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, text_value: "Paste me" }));
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    expect(useComboStore.getState().error).toBe("Content copied to clipboard - please paste manually (Ctrl+V)");

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(useComboStore.getState().error).toBeNull();
  });

  it("reports insertion error and keeps assemble state for retry", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({
      success: false,
      message: "Insert operation failed",
      needs_manual_paste: false,
    });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, text_value: "Retry me" }));
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    const state = useComboStore.getState();
    expect(state.comboState).toBe("assemble");
    expect(state.isInserting).toBe(false);
    expect(state.error).toBe("Insert operation failed");
  });

  it("inserts image-only combo as sequence payload", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(
        1,
        createContent({ id: 1, content_type: "image", text_value: null, image_path: "/tmp/only-image.png" }),
      );
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    expect(mockComboPerformInsertSequence).toHaveBeenCalledWith(
      [{ kind: "image", imagePath: "/tmp/only-image.png" }],
      {},
    );
    expect(useComboStore.getState().error).toBeNull();
  });

  it("treats empty assembled media payload as silent success", async () => {
    act(() => {
      const store = useComboStore.getState();
      store.addSelectedId(1, createContent({ id: 1, content_type: "image", text_value: null, image_path: "   " }));
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    const state = useComboStore.getState();
    expect(mockComboPerformInsertSequence).not.toHaveBeenCalled();
    expect(state.comboState).toBe("normal");
    expect(state.selectedIds).toEqual([]);
    expect(state.comboItems).toEqual([]);
    expect(state.comboResult).toBeNull();
    expect(state.error).toBeNull();
  });

  it("re-resolves selected media to latest text content before assemble", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });

    const staleImage = createContent({
      id: 1,
      rapid_id: 20,
      content_type: "image",
      text_value: null,
      image_path: "   ",
    });

    act(() => {
      useContentDataStore.getState().setContents([staleImage]);
      const store = useComboStore.getState();
      store.addSelectedId(20, staleImage);
      useContentDataStore
        .getState()
        .updateContent(1, { content_type: "text", text_value: "Recovered", image_path: null });
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    expect(mockComboPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Recovered" }], {});
  });

  it("drops a selected text item when latest content turns into unavailable media", async () => {
    const staleText = createContent({ id: 1, rapid_id: 21, content_type: "text", text_value: "Old text" });

    act(() => {
      useContentDataStore.getState().setContents([staleText]);
      const store = useComboStore.getState();
      store.addSelectedId(21, staleText);
      useContentDataStore.getState().updateContent(1, { content_type: "image", text_value: null, image_path: "   " });
      store.enterAssembleState();
    });

    await act(async () => {
      await useComboStore.getState().performInsert();
    });

    const state = useComboStore.getState();
    expect(mockComboPerformInsertSequence).not.toHaveBeenCalled();
    expect(state.comboState).toBe("normal");
    expect(state.error).toBeNull();
  });
});
