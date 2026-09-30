import { asContentId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContent } from "./helpers/contentFactory";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import {
  prepareContentInsert,
  executeOrderedContentInsert,
  executePreparedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";

const mockMultiTokenPerformInsertSequence = vi.fn();
const mockResolveTemplateValuesForTexts = vi.fn();
const mockPlaySound = vi.fn();

vi.mock("../api", () => ({
  multiTokenPerformInsertSequence: (...args: unknown[]) => mockMultiTokenPerformInsertSequence(...args),
}));

vi.mock("../utils/templateInsert", () => ({
  EMPTY_TEMPLATE_VALUES: {},
  resolveTemplateValuesForTexts: (...args: unknown[]) => mockResolveTemplateValuesForTexts(...args),
}));

vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));

describe("insertExecution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiPreferencesStore.getState().setAutoAppendMultiTokenSpace(true);
    useUiPreferencesStore.getState().setMultiTokenSeparator(" ");
    useUiPreferencesStore.getState().setMultiTokenSentenceEnd("");
    useContentDataStore.getState().setContents([]);
    mockMultiTokenPerformInsertSequence.mockResolvedValue({ success: true, message: "ok" });
    mockResolveTemplateValuesForTexts.mockResolvedValue({});
  });

  it("prepares ordered Insert Plan projections in selection order", () => {
    const first = createContent({ id: asContentId(1), rapid_id: asContentId(21), text_value: "Alpha" });
    const second = createContent({
      id: asContentId(2),
      rapid_id: asContentId(22),
      content_type: "file",
      text_value: null,
      file_path: "/tmp/image.png",
    });
    const third = createContent({ id: asContentId(3), rapid_id: asContentId(23), text_value: "Beta" });

    expect(prepareContentInsert([first, second, third])).toEqual({
      text: "Alpha[File]Beta",
      templateVariableTexts: ["Alpha", "Beta"],
      sourceParts: [
        { kind: "text", text: "Alpha" },
        { kind: "file", filePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
      separator: " ",
      sentenceEnd: "",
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

    expect(prepareContentInsert([first, url, third])).toEqual({
      text: "Alpha https://example.com Beta",
      templateVariableTexts: ["Alpha", "https://example.com", "Beta"],
      sourceParts: [
        { kind: "text", text: "Alpha" },
        { kind: "text", text: "https://example.com" },
        { kind: "text", text: "Beta" },
      ],
      separator: " ",
      sentenceEnd: "",
    });
  });

  it("routes single-item insert through the unified ordered path", async () => {
    const content = createContent({ id: asContentId(9), text_value: "Solo" });

    await executeOrderedContentInsert([content]);

    expect(mockResolveTemplateValuesForTexts).toHaveBeenCalledWith(["Solo"]);
    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Solo" }], " ", "", {});
    expect(mockPlaySound).toHaveBeenCalledOnce();
    expect(mockPlaySound).toHaveBeenCalledWith("/sounds/success-2.mp3");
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

    expect(mockResolveTemplateValuesForTexts).toHaveBeenCalledWith(["Alpha", "Beta"]);
    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith(
      [
        { kind: "text", text: "Alpha" },
        { kind: "file", filePath: "/tmp/image.png" },
        { kind: "text", text: "Beta" },
      ],
      " ",
      "",
      {},
    );
  });

  it("sends raw text parts so empty template results cannot leave a separator", async () => {
    const first = createContent({ id: asContentId(1), text_value: "{{first}}" });
    const second = createContent({ id: asContentId(2), text_value: "Tail" });
    const prepared = prepareContentInsert([first, second], " ", "");
    mockResolveTemplateValuesForTexts.mockResolvedValue({ first: "" });

    expect(prepared).toEqual({
      text: "{{first}} Tail",
      templateVariableTexts: ["{{first}}", "Tail"],
      sourceParts: [
        { kind: "text", text: "{{first}}" },
        { kind: "text", text: "Tail" },
      ],
      separator: " ",
      sentenceEnd: "",
    });

    await executePreparedContentInsert(prepared);

    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith(
      [
        { kind: "text", text: "{{first}}" },
        { kind: "text", text: "Tail" },
      ],
      " ",
      "",
      { first: "" },
    );
  });

  it("keeps template extraction on the per-item boundary so a bare brace cannot hide a variable", async () => {
    // Regression: joining "Literal {{" and "{{name}}" for extraction consumed
    // both as one invalid token, so `name` was never requested while the backend
    // still rendered each part separately and failed on the missing value.
    const first = createContent({ id: asContentId(1), text_value: "Literal {{" });
    const second = createContent({ id: asContentId(2), text_value: "{{name}}" });
    const prepared = prepareContentInsert([first, second], " ", "");

    expect(prepared.text).toBe("Literal {{ {{name}}");
    expect(prepared.templateVariableTexts).toEqual(["Literal {{", "{{name}}"]);

    mockResolveTemplateValuesForTexts.mockResolvedValue({ name: "Ada" });
    await executePreparedContentInsert(prepared);

    expect(mockResolveTemplateValuesForTexts).toHaveBeenCalledWith(["Literal {{", "{{name}}"]);
    expect(mockMultiTokenPerformInsertSequence).toHaveBeenCalledWith(
      [
        { kind: "text", text: "Literal {{" },
        { kind: "text", text: "{{name}}" },
      ],
      " ",
      "",
      { name: "Ada" },
    );
  });

  it("returns null for fully non-insertable ordered media payloads", async () => {
    const result = await executeOrderedContentInsert([
      createContent({ id: asContentId(5), content_type: "file", text_value: null, file_path: "   " }),
      createContent({ id: asContentId(6), content_type: "file", text_value: null, file_path: "   " }),
    ]);

    expect(result).toBeNull();
    expect(mockMultiTokenPerformInsertSequence).not.toHaveBeenCalled();
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("rejects when paste simulation fails for multi-item execution", async () => {
    mockMultiTokenPerformInsertSequence.mockRejectedValue(new Error("paste manually"));

    await expect(
      executePreparedContentInsert({
        text: "Alpha Beta",
        templateVariableTexts: ["Alpha", "Beta"],
        sourceParts: [
          { kind: "text", text: "Alpha" },
          { kind: "text", text: "Beta" },
        ],
        separator: " ",
        sentenceEnd: "",
      }),
    ).rejects.toThrow("paste manually");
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
    ).toEqual([first, second, third]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(2), [1, 2, 3], (contentId) => contentById.get(contentId)),
    ).toEqual([first, second, third]);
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
    ).toEqual([]);

    expect(
      resolveOrderedSelectionMiddleClickInsert(asContentId(2), [1, 3], (contentId) => contentById.get(contentId)),
    ).toEqual([]);
  });
});
