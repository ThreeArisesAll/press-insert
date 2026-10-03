import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransferContentsResult } from "../api/contents";
import { asContentId, asLibraryId, type Content } from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { transferContentsToLibrary, selectMultipleContents, setContentFocusId } from "../store/stateActions";
import { createContent, createLibrary } from "./helpers/contentFactory";

const { mockTransfer, mockGetContentsBulk } = vi.hoisted(() => ({
  mockTransfer: vi.fn(),
  mockGetContentsBulk: vi.fn(),
}));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  transferContentsToLibrary: mockTransfer,
  getContentsBulk: mockGetContentsBulk,
}));

const sourceId = asLibraryId(1);
const targetId = asLibraryId(2);
const firstId = asContentId(1);
const secondId = asContentId(2);

function seed(contents: Content[]): void {
  useContentDataStore.setState({ contents, selectedContentId: null, focusContentId: null });
  useSelectionStore.getState().clearSelection();
  useLibraryStore.getState().setLibraries([createLibrary({ id: sourceId }), createLibrary({ id: targetId })]);
}

function result(contents: Content[], movedIds = [firstId]): TransferContentsResult {
  return {
    moved_content_ids: movedIds,
    content_id_watermark: 3,
    affected_libraries: [
      { library_id: sourceId, contents: contents.filter((content) => content.library_id === sourceId) },
      { library_id: targetId, contents: contents.filter((content) => content.library_id === targetId) },
    ],
  };
}

describe("transferContentsToLibrary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed([]);
  });

  it("returns success for an empty selection without a native operation", async () => {
    expect(await transferContentsToLibrary([], targetId)).toEqual({ ok: true });
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it("rejects a missing selected content before starting the batch", async () => {
    seed([createContent({ id: firstId })]);
    expect(await transferContentsToLibrary([firstId, asContentId(999)], targetId)).toEqual({
      ok: false,
      reason: "not-found",
      message: "Cannot find content to transfer",
    });
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it.each([
    [[firstId], "Cannot transfer content within the same library"],
    [[firstId, secondId], "Selected content is already in the target library"],
  ])("rejects a selection entirely in the target library", async (ids, message) => {
    seed([
      createContent({ id: firstId, library_id: targetId }),
      createContent({ id: secondId, library_id: targetId, position: 1 }),
    ]);
    expect(await transferContentsToLibrary(ids, targetId)).toEqual({ ok: false, reason: "same-library", message });
    expect(mockTransfer).not.toHaveBeenCalled();
  });

  it("sends one ordered deduplicated selection including target members and preserves IDs", async () => {
    const first = createContent({ id: firstId, position: 1 });
    const second = createContent({ id: secondId, position: 0 });
    const alreadyThere = createContent({ id: asContentId(3), library_id: targetId });
    seed([first, second, alreadyThere]);
    mockTransfer.mockResolvedValueOnce(
      result(
        [
          { ...second, library_id: targetId, position: 0 },
          { ...first, library_id: targetId, position: 1 },
          { ...alreadyThere, position: 2 },
        ],
        [secondId, firstId],
      ),
    );

    expect(await transferContentsToLibrary([secondId, firstId, secondId, alreadyThere.id], targetId)).toEqual({
      ok: true,
    });
    expect(mockTransfer).toHaveBeenCalledExactlyOnceWith([secondId, firstId, alreadyThere.id], targetId);
    expect(mockGetContentsBulk).not.toHaveBeenCalled();
    expect(
      useContentDataStore.getState().contents.map(({ id, library_id, position }) => [id, library_id, position]),
    ).toEqual([
      [firstId, targetId, 1],
      [secondId, targetId, 0],
      [alreadyThere.id, targetId, 2],
    ]);
  });

  it("keeps the visible source until the native batch commits", async () => {
    const first = createContent({ id: firstId });
    seed([first]);
    let resolve!: (value: TransferContentsResult) => void;
    mockTransfer.mockReturnValueOnce(
      new Promise<TransferContentsResult>((done) => {
        resolve = done;
      }),
    );
    const pending = transferContentsToLibrary([firstId], targetId);
    expect(useContentDataStore.getState().contents).toEqual([first]);
    resolve(result([{ ...first, library_id: targetId }]));
    await pending;
    expect(useContentDataStore.getState().contents[0].library_id).toBe(targetId);
  });

  it("allows only one user batch at a time including disjoint selections", async () => {
    const first = createContent({ id: firstId });
    const second = createContent({ id: secondId, position: 1 });
    seed([first, second]);
    let resolve!: (value: TransferContentsResult) => void;
    mockTransfer.mockReturnValueOnce(
      new Promise<TransferContentsResult>((done) => {
        resolve = done;
      }),
    );
    const pending = transferContentsToLibrary([firstId], targetId);
    expect(await transferContentsToLibrary([secondId], targetId)).toMatchObject({ ok: false, reason: "in-flight" });
    expect(mockTransfer).toHaveBeenCalledTimes(1);
    resolve(
      result([
        { ...first, library_id: targetId },
        { ...second, position: 0 },
      ]),
    );
    await pending;
  });

  it("clears only moved members of an unchanged selection and preserves remaining focus", async () => {
    const first = createContent({ id: firstId });
    const second = createContent({ id: secondId, position: 1 });
    seed([first, second]);
    selectMultipleContents([firstId, secondId], "search-results");
    setContentFocusId(secondId);
    mockTransfer.mockResolvedValueOnce(
      result([
        { ...first, library_id: targetId },
        { ...second, position: 0 },
      ]),
    );
    await transferContentsToLibrary([firstId], targetId);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
    expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
    expect(useContentDataStore.getState().focusContentId).toBe(secondId);
  });

  it("releases the batch guard after failure without a recovery query", async () => {
    const first = createContent({ id: firstId });
    seed([first]);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    mockTransfer.mockRejectedValueOnce(new Error("capacity exceeded"));
    mockTransfer.mockResolvedValueOnce(result([{ ...first, library_id: targetId }]));
    expect(await transferContentsToLibrary([firstId], targetId)).toEqual({
      ok: false,
      reason: "api-error",
      message: "capacity exceeded",
    });
    expect(useContentDataStore.getState().contents).toEqual([first]);
    expect(await transferContentsToLibrary([firstId], targetId)).toEqual({ ok: true });
    expect(mockGetContentsBulk).not.toHaveBeenCalled();
    errorLog.mockRestore();
  });
});
