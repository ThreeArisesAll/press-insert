import { asContentId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContent } from "./helpers/contentFactory";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import {
  buildOrderedContentInsertPayload,
  executeOrderedContentInsert,
  executeOrderedInsertPayload,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";

const mockMultiTokenPerformInsertSequence = vi.fn();
const mockResolveTemplateValuesForText = vi.fn();

vi.mock("../api", () => ({
  multiTokenPerformInsertSequence: (...args: unknown[]) => mockMultiTokenPerformInsertSequence(...args),
}));

vi.mock("../utils/templateInsert", () => ({
  EMPTY_TEMPLATE_VALUES: {},
  resolveTemplateValuesForText: (...args: unknown[]) => mockResolveTemplateValuesForText(...args),
}));

describe("insertExecution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(true);
    useUiPreferencesStore.getState().setMultiTokenSeparator(" ");
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("");
    useContentDataStore.getState().setContents([]);
    mockMultiTokenPerformInsertSequence.mockResolvedValue({ success: true, message: "ok", needs_manual_paste: false });
    mockResolveTemplateValuesForText.mockResolvedValue({});
  });

  it("builds ordered insert payloads in selection order", () => {
    const first = createContent({ id: asContentId(1), rapid_id: asContentId(21), text_value: "Alpha" });
    const second = createContent({
      id: asContentId(2),
      rapid_id: asContentId(22),
      content_type: "file",
      text_value: null,
      file_path: "/tmp/image.png",
    });
    const third = createContent({ id: asContentId(3), rapid_id: asContentId(23), text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, second, third])).toEqual({
      text: "Alpha[File]Beta",
      templateText: "Alpha\nBeta",
      parts: [
        { kind: "text", text: "Alpha" },
        { kind: "file", filePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
    });
  });

  it("includes URL content url_value as text-like in the payload", () => {
    const first = createContent({ id: asContentId(1), rapid_id: asContentId(11), text_value: "Alpha" });
    const url = createContent({
      id: asContentId(2),
      rapid_id: asContentId(22),
      content_type: "url",
      text_value: null,
      url_value: "https://example.com",
    });
    const third = createContent({ id: asContentId(3), rapid_id: asContentId(33), text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, url, third])).toEqual({
      text: "Alpha https://example.com Beta",
      templateText: "Alpha https://example.com Beta",
      parts: [{ kind: "text", text: "Alpha https://example.com Beta" }],
    });
  });

  it("routes single-item insert through the unified ordered path", async () => {
    const content = createContent({ id: asContentId(9), text_value: "Solo" });

    await executeOrderedContentInsert([content]);

    expect(mockResolveTemplateValuesForText).toHaveBeenCalledWith("Solo");
    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Solo" }], {});
  });

  it("executes multi-select insert through multi-token sequence with one template resolution", async () => {
    const first = createContent({ id: asContentId(1), text_value: "Alpha" });
    const second = createContent({
      id: asContentId(2),
      content_type: "file",
      text_value: null,
      file_path: "/tmp/image.png",
    });
    const third = createContent({ id: asContentId(3), text_value: "Beta" });

    await executeOrderedContentInsert([first, second, third]);

    expect(mockResolveTemplateValuesForText).toHaveBeenCalledWith("Alpha\nBeta");
    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith(
      [
        { kind: "text", text: "Alpha" },
        { kind: "file", filePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
      {},
    );
  });

  it("returns null for fully non-insertable ordered media payloads", async () => {
    const result = await executeOrderedContentInsert([
      createContent({ id: asContentId(5), content_type: "file", text_value: null, file_path: "   " }),
      createContent({ id: asContentId(6), content_type: "file", text_value: null, file_path: "   " }),
    ]);

    expect(result).toBeNull();
    expect(mockMultiTokenPerformInsertSequence).not.toHaveBeenCalled();
  });

  it("passes through manual paste results for multi-item execution", async () => {
    mockMultiTokenPerformInsertSequence.mockResolvedValue({
      success: false,
      message: "paste manually",
      needs_manual_paste: true,
    });

    const result = await executeOrderedInsertPayload({
      text: "Alpha Beta",
      templateText: "Alpha Beta",
      parts: [{ kind: "text", text: "Alpha Beta" }],
    });

    expect(result).toEqual({ success: false, message: "paste manually", needs_manual_paste: true });
  });

  it("treats middle-click on any selected row as ordered full-selection insert", () => {
    const first = createContent({ id: asContentId(1), text_value: "First" });
    const second = createContent({ id: asContentId(2), text_value: "Second" });
    const third = createContent({ id: asContentId(3), text_value: "Third" });
    const contentById = new Map([
      [1, first],
      [2, second],
      [3, third],
    ]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(1), [1, 2, 3], (contentId) => contentById.get(contentId)),
    ).toEqual({ shouldInsertOrderedSelection: true, orderedContents: [first, second, third] });

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(2), [1, 2, 3], (contentId) => contentById.get(contentId)),
    ).toEqual({ shouldInsertOrderedSelection: true, orderedContents: [first, second, third] });
  });

  it("does not treat unselected or single-selected rows as ordered full-selection insert", () => {
    const first = createContent({ id: asContentId(1), text_value: "First" });
    const second = createContent({ id: asContentId(2), text_value: "Second" });
    const contentById = new Map([
      [1, first],
      [2, second],
    ]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(2), [1], (contentId) => contentById.get(contentId)),
    ).toEqual({ shouldInsertOrderedSelection: false, orderedContents: [] });

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(2), [1, 3], (contentId) => contentById.get(contentId)),
    ).toEqual({ shouldInsertOrderedSelection: false, orderedContents: [] });
  });

  // -------------------------------------------------------------------
  // sentence-end suffix tests
  // -------------------------------------------------------------------

  it("appends sentence-end to the last text block when the sequence ends with text", () => {
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("。");
    const first = createContent({ id: asContentId(1), text_value: "Alpha" });
    const second = createContent({ id: asContentId(2), text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, second])).toEqual({
      text: "Alpha Beta。",
      templateText: "Alpha Beta。",
      parts: [{ kind: "text", text: "Alpha Beta。" }],
    });
  });

  it("appends sentence-end to the text block before a trailing file", () => {
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("。");
    const first = createContent({ id: asContentId(1), text_value: "Alpha" });
    const file = createContent({
      id: asContentId(2),
      content_type: "file",
      text_value: null,
      file_path: "/tmp/image.png",
    });

    expect(buildOrderedContentInsertPayload([first, file])).toEqual({
      text: "Alpha。[File]",
      templateText: "Alpha。",
      parts: [
        { kind: "text", text: "Alpha。" },
        { kind: "file", filePath: "/tmp/image.png" },
      ],
    });
  });

  it("appends sentence-end only to the last text block when a file is in the middle", () => {
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("。");
    const first = createContent({ id: asContentId(1), text_value: "A" });
    const file = createContent({
      id: asContentId(2),
      content_type: "file",
      text_value: null,
      file_path: "/tmp/image.png",
    });
    const third = createContent({ id: asContentId(3), text_value: "B" });

    expect(buildOrderedContentInsertPayload([first, file, third])).toEqual({
      text: "A[File]B。",
      templateText: "A\nB。",
      parts: [
        { kind: "text", text: "A" },
        { kind: "file", filePath: "/tmp/image.png" },
        { kind: "text", text: "B。" },
      ],
    });
  });

  it("does not append sentence-end when autoAppendMultiTokenSpace is disabled", () => {
    useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(false);
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("。");
    const first = createContent({ id: asContentId(1), text_value: "Alpha" });
    const second = createContent({ id: asContentId(2), text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, second])).toEqual({
      text: "AlphaBeta",
      templateText: "AlphaBeta",
      parts: [{ kind: "text", text: "AlphaBeta" }],
    });
  });

  it("does not append sentence-end when it is empty", () => {
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("");
    const first = createContent({ id: asContentId(1), text_value: "Alpha" });
    const second = createContent({ id: asContentId(2), text_value: "Beta" });

    expect(buildOrderedContentInsertPayload([first, second])).toEqual({
      text: "Alpha Beta",
      templateText: "Alpha Beta",
      parts: [{ kind: "text", text: "Alpha Beta" }],
    });
  });
});
