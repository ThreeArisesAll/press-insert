import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content } from "../types";
import { useAppStore } from "../store/useAppStore";
import {
  buildOrderedContentInsertPayload,
  executeContentInsert,
  executeOrderedContentInsert,
  executeOrderedInsertPayload,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";

const mockCopyAndPasteContent = vi.fn();
const mockComboPerformInsertSequence = vi.fn();
const mockResolveTemplateValuesForContent = vi.fn();
const mockResolveTemplateValuesForText = vi.fn();

vi.mock("../api/tauri", () => ({
  copyAndPasteContent: (...args: unknown[]) => mockCopyAndPasteContent(...args),
  comboPerformInsertSequence: (...args: unknown[]) => mockComboPerformInsertSequence(...args),
}));

vi.mock("../utils/templateInsert", () => ({
  EMPTY_TEMPLATE_VALUES: {},
  resolveTemplateValuesForContent: (...args: unknown[]) =>
    mockResolveTemplateValuesForContent(...args),
  resolveTemplateValuesForText: (...args: unknown[]) => mockResolveTemplateValuesForText(...args),
}));

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Hello",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    note_image_path: overrides?.note_image_path ?? null,
    tags: overrides?.tags ?? [],
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? 1,
    updated_at: overrides?.updated_at ?? 1,
  };
}

describe("insertExecution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().setAutoAppendComboSpace(true);
    useAppStore.getState().setContents([]);
    mockCopyAndPasteContent.mockResolvedValue({
      success: true,
      message: "ok",
      needs_manual_paste: false,
    });
    mockComboPerformInsertSequence.mockResolvedValue({
      success: true,
      message: "ok",
      needs_manual_paste: false,
    });
    mockResolveTemplateValuesForContent.mockResolvedValue({});
    mockResolveTemplateValuesForText.mockResolvedValue({});
  });

  it("builds ordered insert payloads in selection order", () => {
    const first = createContent({ id: 1, rapid_id: 21, text_value: "Alpha" });
    const second = createContent({
      id: 2,
      rapid_id: 22,
      content_type: "image",
      text_value: null,
      image_path: "/tmp/image.png",
    });
    const third = createContent({ id: 3, rapid_id: 23, text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, second, third])).toEqual({
      text: "Alpha[Image]Beta",
      templateText: "Alpha\nBeta",
      contentIds: [21, 22, 23],
      parts: [
        { kind: "text", text: "Alpha" },
        { kind: "image", imagePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
    });
  });

  it("keeps the single-item insert path for one content item", async () => {
    const content = createContent({ id: 9, text_value: "Solo" });

    await executeOrderedContentInsert([content]);

    expect(mockResolveTemplateValuesForContent).toHaveBeenCalledWith(content);
    expect(mockCopyAndPasteContent).toHaveBeenCalledWith(9, {});
    expect(mockComboPerformInsertSequence).not.toHaveBeenCalled();
  });

  it("executes multi-select insert through combo sequence with one template resolution", async () => {
    const first = createContent({ id: 1, text_value: "Alpha" });
    const second = createContent({
      id: 2,
      content_type: "image",
      text_value: null,
      image_path: "/tmp/image.png",
    });
    const third = createContent({ id: 3, text_value: "Beta" });

    await executeOrderedContentInsert([first, second, third]);

    expect(mockResolveTemplateValuesForText).toHaveBeenCalledWith("Alpha\nBeta");
    expect(mockComboPerformInsertSequence).toHaveBeenCalledWith(
      [
        { kind: "text", text: "Alpha" },
        { kind: "image", imagePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
      {}
    );
  });

  it("returns null for fully non-insertable ordered media payloads", async () => {
    const result = await executeOrderedContentInsert([
      createContent({
        id: 5,
        content_type: "image",
        text_value: null,
        image_path: "   ",
      }),
      createContent({
        id: 6,
        content_type: "audio",
        text_value: null,
        audio_path: "   ",
      }),
    ]);

    expect(result).toBeNull();
    expect(mockComboPerformInsertSequence).not.toHaveBeenCalled();
  });

  it("passes through manual paste results for multi-item execution", async () => {
    mockComboPerformInsertSequence.mockResolvedValue({
      success: false,
      message: "paste manually",
      needs_manual_paste: true,
    });

    const result = await executeOrderedInsertPayload({
      text: "Alpha Beta",
      templateText: "Alpha Beta",
      contentIds: [1, 2],
      parts: [{ kind: "text", text: "Alpha Beta" }],
    });

    expect(result).toEqual({
      success: false,
      message: "paste manually",
      needs_manual_paste: true,
    });
  });

  it("falls back to app-store lookup for single content execution", async () => {
    const content = createContent({ id: 42, text_value: "Lookup me" });
    useAppStore.getState().setContents([content]);

    await executeContentInsert(42);

    expect(mockResolveTemplateValuesForContent).toHaveBeenCalledWith(content);
    expect(mockCopyAndPasteContent).toHaveBeenCalledWith(42, {});
  });

  it("treats middle-click on any selected row as ordered full-selection insert", () => {
    const first = createContent({ id: 1, text_value: "First" });
    const second = createContent({ id: 2, text_value: "Second" });
    const third = createContent({ id: 3, text_value: "Third" });
    const contentById = new Map([
      [1, first],
      [2, second],
      [3, third],
    ]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(1, [1, 2, 3], (contentId) =>
        contentById.get(contentId)
      )
    ).toEqual({
      shouldInsertOrderedSelection: true,
      orderedContents: [first, second, third],
    });

    expect(
      resolveOrderedSelectionMiddleClickInsert(2, [1, 2, 3], (contentId) =>
        contentById.get(contentId)
      )
    ).toEqual({
      shouldInsertOrderedSelection: true,
      orderedContents: [first, second, third],
    });
  });

  it("does not treat unselected or single-selected rows as ordered full-selection insert", () => {
    const first = createContent({ id: 1, text_value: "First" });
    const second = createContent({ id: 2, text_value: "Second" });
    const contentById = new Map([
      [1, first],
      [2, second],
    ]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(2, [1], (contentId) => contentById.get(contentId))
    ).toEqual({
      shouldInsertOrderedSelection: false,
      orderedContents: [],
    });

    expect(
      resolveOrderedSelectionMiddleClickInsert(2, [1, 3], (contentId) => contentById.get(contentId))
    ).toEqual({
      shouldInsertOrderedSelection: false,
      orderedContents: [],
    });
  });
});
