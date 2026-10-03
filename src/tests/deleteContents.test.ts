import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteContents } from "../utils/deleteContents";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { asContentId, asLibraryId } from "../types";
import { createContent } from "./helpers/contentFactory";

const mocks = vi.hoisted(() => ({ deleteContent: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  deleteContent: mocks.deleteContent,
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("deleteContents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
    useSelectionStore.getState().clearSelection();
  });

  it("applies each confirmed deletion immediately and preserves partial success on a later failure", async () => {
    const first = createContent({ id: asContentId(1) });
    const second = createContent({ id: asContentId(2) });
    const survivor = createContent({ id: asContentId(3), text_value: "original" });
    useContentDataStore.setState({ contents: [first, second, survivor] });
    useSelectionStore.getState().setSelectedContentIds([first.id, second.id], "content-list");
    const firstDelete = deferred();
    const secondDelete = deferred();
    mocks.deleteContent.mockReturnValueOnce(firstDelete.promise).mockReturnValueOnce(secondDelete.promise);
    const operation = deleteContents([first.id, second.id]);
    const rejected = expect(operation).rejects.toThrow("second delete failed");

    const edited = { ...survivor, text_value: "edited during delete", library_id: asLibraryId(2) };
    const added = createContent({ id: asContentId(4), text_value: "created during delete" });
    useContentDataStore.getState().setContents([first, second, edited, added]);
    useContentDataStore.getState().setSelectedContentId(survivor.id);
    useContentDataStore.getState().setFocusContentId(survivor.id);
    useSelectionStore.getState().setSelectedContentIds([first.id, survivor.id, second.id], "search-results");
    firstDelete.resolve();
    await Promise.resolve();

    expect(useContentDataStore.getState().contents).toEqual([second, edited, added]);
    expect(mocks.deleteContent).toHaveBeenNthCalledWith(2, second.id);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([survivor.id, second.id]);

    secondDelete.reject(new Error("second delete failed"));
    await rejected;

    expect(useContentDataStore.getState().contents).toEqual([second, edited, added]);
    expect(useContentDataStore.getState().selectedContentId).toBe(survivor.id);
    expect(useContentDataStore.getState().focusContentId).toBe(survivor.id);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
    expect(useSelectionStore.getState().selectedContentIds).toEqual([survivor.id, second.id]);
  });

  it("preserves a newer selection after all requested deletions succeed", async () => {
    const first = createContent({ id: asContentId(1) });
    const second = createContent({ id: asContentId(2) });
    const selected = createContent({ id: asContentId(3) });
    useContentDataStore.setState({ contents: [first, second, selected], selectedContentId: first.id });
    useSelectionStore.getState().setSelectedContentIds([first.id, second.id], "content-list");
    const firstDelete = deferred();
    const secondDelete = deferred();
    mocks.deleteContent.mockReturnValueOnce(firstDelete.promise).mockReturnValueOnce(secondDelete.promise);
    const operation = deleteContents([first.id, second.id]);

    firstDelete.resolve();
    await Promise.resolve();
    useContentDataStore.getState().setSelectedContentId(selected.id);
    useContentDataStore.getState().setFocusContentId(selected.id);
    useSelectionStore.getState().setSelectedContentIds([selected.id], "search-results");
    secondDelete.resolve();
    await operation;

    expect(useContentDataStore.getState().contents).toEqual([selected]);
    expect(useContentDataStore.getState().selectedContentId).toBe(selected.id);
    expect(useContentDataStore.getState().focusContentId).toBe(selected.id);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([selected.id]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
  });

  it("removes the confirmed ID from its current library without restoring an older snapshot", async () => {
    const target = createContent({ id: asContentId(1) });
    const survivor = createContent({ id: asContentId(2) });
    useContentDataStore.setState({ contents: [target, survivor], focusContentId: target.id });
    useSelectionStore.getState().setSelectedContentIds([target.id], "content-list");
    const deletion = deferred();
    mocks.deleteContent.mockReturnValue(deletion.promise);
    const operation = deleteContents([target.id]);
    const editedSurvivor = { ...survivor, note_text: "latest note" };
    useContentDataStore
      .getState()
      .setContents([{ ...target, library_id: asLibraryId(2), text_value: "moved while pending" }, editedSurvivor]);

    deletion.resolve();
    await operation;

    expect(useContentDataStore.getState().contents).toEqual([editedSurvivor]);
    expect(useContentDataStore.getState().focusContentId).toBeNull();
    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    expect(useSelectionStore.getState().selectionScope).toBeNull();
  });
});
