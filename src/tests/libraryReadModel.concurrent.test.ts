import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshLibraryData, useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { asContentId, asLibraryId, type Content, type Library } from "../types";
import { createContent, createLibrary } from "./helpers/contentFactory";
import { insertContentWithPositionShift } from "../utils/contentPlacement";

const { getLibraries, getContents, getContentsBulk } = vi.hoisted(() => ({
  getLibraries: vi.fn(),
  getContents: vi.fn(),
  getContentsBulk: vi.fn(),
}));
vi.mock("../api", () => ({ getLibraries, getContents, getContentsBulk }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const sourceId = asLibraryId(1);
const targetId = asLibraryId(2);
const firstId = asContentId(1);
const secondId = asContentId(2);
let libraries: Library[];
let first: Content;
let second: Content;

describe("library read model query acceptance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    libraries = [createLibrary({ id: sourceId }), createLibrary({ id: targetId })];
    first = createContent({ id: firstId, library_id: sourceId, text_value: "initial" });
    second = createContent({ id: secondId, library_id: targetId });
    useLibraryStore.setState({ libraries, selectedLibraryId: sourceId });
    useContentDataStore.setState({ contents: [first, second], selectedContentId: firstId, focusContentId: firstId });
    getLibraries.mockResolvedValue(libraries);
    getContentsBulk.mockResolvedValue([first, second]);
  });

  it("keeps edits, moves and the current selection while accepting unchanged native fields", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    useContentDataStore.getState().updateContent(firstId, { text_value: "edited", tags: ["new"] });
    const edited = useContentDataStore.getState().contents[0];
    useContentDataStore.getState().setContents([{ ...edited, library_id: targetId, position: 5 }, second]);
    useContentDataStore.getState().setSelectedContentId(secondId);
    useContentDataStore.getState().setFocusContentId(secondId);
    read.resolve([{ ...first, text_value: "stale", note_text: "native note", position: 8 }]);
    await pending;

    expect(useContentDataStore.getState().contents.find((content) => content.id === firstId)).toMatchObject({
      library_id: targetId,
      position: 5,
      text_value: "edited",
      tags: ["new"],
      note_text: "native note",
      updated_at: edited.updated_at,
    });
    expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
    expect(useContentDataStore.getState().focusContentId).toBe(secondId);
  });

  it("retains acknowledged payload and tags changed back to their original values", async () => {
    first = { ...first, tags: ["original"] };
    useContentDataStore.getState().setContents([first, second]);
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    useContentDataStore.getState().updateContent(firstId, { text_value: "intermediate", tags: ["intermediate"] });
    const captured = { ...useContentDataStore.getState().contents[0], note_text: "native note" };
    useContentDataStore.getState().updateContent(firstId, { text_value: first.text_value, tags: ["original"] });
    const latest = useContentDataStore.getState().contents[0];
    read.resolve([captured]);
    await pending;

    expect(useContentDataStore.getState().contents.find((content) => content.id === firstId)).toMatchObject({
      text_value: first.text_value,
      tags: ["original"],
      note_text: "native note",
      updated_at: latest.updated_at,
    });
    expect(getContents).toHaveBeenCalledTimes(1);
  });

  it("retains a move and placement restored to their original values after a bulk snapshot", async () => {
    const read = deferred<Content[]>();
    getContentsBulk.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData();
    await Promise.resolve();
    const moved = { ...first, library_id: targetId, position: first.position + 7, created_at: first.created_at + 10 };
    useContentDataStore.getState().setContents([moved, second]);
    useContentDataStore.getState().setContents([{ ...first }, second]);
    read.resolve([{ ...moved, note_text: "native note" }, second]);
    await pending;

    expect(useContentDataStore.getState().contents.find((content) => content.id === firstId)).toMatchObject({
      library_id: sourceId,
      position: first.position,
      created_at: first.created_at,
      note_text: "native note",
    });
    expect(getContentsBulk).toHaveBeenCalledTimes(1);
  });

  it("does not restore a deleted row or a create/delete pair absent from the starting snapshot", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    const created = createContent({ id: asContentId(3), library_id: sourceId });
    useContentDataStore.getState().createContent(created);
    useContentDataStore.getState().deleteContent(created.id);
    useContentDataStore.getState().deleteContent(firstId);
    read.resolve([first, created]);
    await pending;

    expect(useContentDataStore.getState().contents).toEqual([second]);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("keeps a confirmed creation when an earlier read contains only the old rows", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    const created = createContent({ id: asContentId(3), library_id: sourceId, position: 0 });
    const state = useContentDataStore.getState();
    state.setContents(insertContentWithPositionShift(state.contents, created));
    getContents.mockResolvedValueOnce([{ ...first, position: 1 }, created]);
    read.resolve([first]);
    await pending;

    expect(useContentDataStore.getState().contents.find((content) => content.id === created.id)).toEqual(created);
    expect(useContentDataStore.getState().contents.find((content) => content.id === firstId)?.position).toBe(1);
  });

  it("keeps optimistic positions through an absence confirmation before their write completes", async () => {
    first = { ...first, position: 0 };
    useContentDataStore.getState().setContents([first, second]);
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    const created = createContent({ id: asContentId(3), library_id: sourceId, position: 0 });
    const state = useContentDataStore.getState();
    state.setContents(insertContentWithPositionShift(state.contents, created));
    const current = useContentDataStore.getState().contents;
    useContentDataStore
      .getState()
      .setContents(
        current.map((content) =>
          content.id === firstId || content.id === created.id ?
            { ...content, position: content.id === firstId ? 0 : 1 }
          : content,
        ),
      );
    // Native creation is acknowledged, but the subsequent swap has not
    // persisted yet. Its successful writer does not republish positions.
    getContents.mockResolvedValueOnce([{ ...first, position: 1 }, created]);
    read.resolve([first]);
    await pending;

    const positions = useContentDataStore
      .getState()
      .contents.filter((content) => content.library_id === sourceId)
      .map((content) => [content.id, content.position]);
    expect(positions).toEqual([
      [firstId, 0],
      [created.id, 1],
    ]);
    expect(getContents).toHaveBeenCalledTimes(2);
  });

  it("keeps a clear operation and allows later creations in the cleared library", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    useContentDataStore.getState().removeContentsByLibrary(sourceId);
    const created = createContent({ id: asContentId(3), library_id: sourceId });
    useContentDataStore.getState().createContent(created);
    getContents.mockResolvedValueOnce([created]);
    read.resolve([first]);
    await pending;

    expect(useContentDataStore.getState().contents).toEqual([second, created]);
  });

  it("accepts only the latest request for the same library regardless of completion order", async () => {
    const old = deferred<Content[]>();
    const latest = deferred<Content[]>();
    getContents.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const oldPending = refreshLibraryData(sourceId);
    const latestPending = refreshLibraryData(sourceId);
    const fresh = { ...first, text_value: "latest" };
    latest.resolve([fresh]);
    expect(await latestPending).toEqual([fresh]);
    old.resolve([{ ...first, text_value: "old" }]);
    expect(await oldPending).toBeNull();

    expect(useContentDataStore.getState().contents.find((content) => content.id === firstId)).toEqual(fresh);
  });

  it("lets independent library reads complete without cancelling each other", async () => {
    const source = deferred<Content[]>();
    const target = deferred<Content[]>();
    getContents.mockReturnValueOnce(source.promise).mockReturnValueOnce(target.promise);
    const sourcePending = refreshLibraryData(sourceId);
    const targetPending = refreshLibraryData(targetId);
    target.resolve([{ ...second, text_value: "target fresh" }]);
    await targetPending;
    source.resolve([{ ...first, text_value: "source fresh" }]);
    await sourcePending;

    expect(useContentDataStore.getState().contents.map((content) => content.text_value)).toEqual([
      "source fresh",
      "target fresh",
    ]);
  });

  it("does not let an older full query overtake a newer single-library query during library loading", async () => {
    const libraryRead = deferred<Library[]>();
    getLibraries.mockReturnValueOnce(libraryRead.promise);
    const fullPending = refreshLibraryData();
    const fresh = { ...first, text_value: "newer partial" };
    getContents.mockResolvedValueOnce([fresh]);
    await refreshLibraryData(sourceId);
    libraryRead.resolve(libraries);
    getContentsBulk.mockResolvedValueOnce([first, { ...second, text_value: "bulk target" }]);
    await fullPending;

    expect(useContentDataStore.getState().contents).toEqual([fresh, { ...second, text_value: "bulk target" }]);
  });

  it("preserves library deletion, creation, metadata edits and the latest selection", async () => {
    const bulk = deferred<Content[]>();
    getContentsBulk.mockReturnValueOnce(bulk.promise);
    const pending = refreshLibraryData();
    // Let the full query reach its content request before changing local state.
    await Promise.resolve();
    const created = createLibrary({ id: asLibraryId(3), name: "new library" });
    useLibraryStore.getState().deleteLibrary(sourceId);
    useContentDataStore.getState().removeContentsByLibrary(sourceId);
    useLibraryStore.getState().updateLibrary(targetId, { name: "renamed", position: 4 });
    useLibraryStore.getState().createLibrary(created);
    useLibraryStore.getState().setSelectedLibraryId(created.id);
    bulk.resolve([first, second]);
    await pending;

    expect(useLibraryStore.getState().libraries).toEqual([
      expect.objectContaining({ id: targetId, name: "renamed", position: 4 }),
      created,
    ]);
    expect(useLibraryStore.getState().selectedLibraryId).toBe(created.id);
    expect(useContentDataStore.getState().contents).toEqual([second]);
  });

  it("commits neither cache on full-query failure and can retry", async () => {
    getLibraries.mockResolvedValueOnce([createLibrary({ id: asLibraryId(3) })]);
    getContentsBulk.mockRejectedValueOnce(new Error("bulk failed"));
    await expect(refreshLibraryData()).rejects.toThrow("bulk failed");
    expect(useLibraryStore.getState().libraries).toEqual(libraries);
    expect(useContentDataStore.getState().contents).toEqual([first, second]);

    getContentsBulk.mockResolvedValueOnce([{ ...first, text_value: "retry accepted" }, second]);
    await refreshLibraryData();
    expect(useContentDataStore.getState().contents[0].text_value).toBe("retry accepted");
  });

  it("removes unchanged rows evicted by the native query and prunes their selection", async () => {
    getContents.mockResolvedValueOnce([]);
    await refreshLibraryData(sourceId);
    expect(useContentDataStore.getState().contents).toEqual([second]);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
    expect(useContentDataStore.getState().focusContentId).toBeNull();
  });

  it("confirms absence after an edit so a later native capacity eviction removes the row", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    useContentDataStore.getState().updateContent(firstId, { text_value: "confirmed edit" });
    const newest = createContent({ id: asContentId(1001), library_id: sourceId });
    getContents.mockResolvedValueOnce([newest]);
    read.resolve([newest]);
    await pending;

    expect(getContents).toHaveBeenCalledTimes(2);
    expect(useContentDataStore.getState().contents).toEqual([second, newest]);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("keeps the existing cache if the confirmation read fails", async () => {
    const read = deferred<Content[]>();
    getContents.mockReturnValueOnce(read.promise);
    const pending = refreshLibraryData(sourceId);
    useContentDataStore.getState().updateContent(firstId, { text_value: "confirmed edit" });
    const current = useContentDataStore.getState().contents;
    getContents.mockRejectedValueOnce(new Error("confirmation unavailable"));
    read.resolve([]);
    await expect(pending).rejects.toThrow("confirmation unavailable");
    expect(useContentDataStore.getState().contents).toEqual(current);
    expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
  });
});
