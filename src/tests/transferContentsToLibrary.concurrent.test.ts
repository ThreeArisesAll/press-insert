import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransferContentsResult } from "../api/contents";
import { asContentId, asLibraryId, type Content } from "../types";
import { refreshLibraryData, useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { transferContentsToLibrary, selectSingleContent, setContentFocusId } from "../store/stateActions";
import { createContent, createLibrary } from "./helpers/contentFactory";
import { insertContentWithPositionShift } from "../utils/contentPlacement";

const { mockTransfer, mockGetContents } = vi.hoisted(() => ({ mockTransfer: vi.fn(), mockGetContents: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  transferContentsToLibrary: mockTransfer,
  getContents: mockGetContents,
}));

const sourceId = asLibraryId(1);
const targetId = asLibraryId(2);
const firstId = asContentId(1);
const secondId = asContentId(2);
const targetContentId = asContentId(3);
const newId = asContentId(4);
let first: Content;
let second: Content;
let target: Content;

function startTransfer() {
  let resolve!: (value: TransferContentsResult) => void;
  let reject!: (error: Error) => void;
  mockTransfer.mockReturnValueOnce(
    new Promise<TransferContentsResult>((done, fail) => {
      resolve = done;
      reject = fail;
    }),
  );
  const pending = transferContentsToLibrary([firstId], targetId);
  return { pending, resolve, reject };
}

function nativeResult(
  targetContents: Content[] = [
    { ...first, library_id: targetId, position: 0, created_at: 10, updated_at: 10 },
    { ...target, position: 1 },
  ],
): TransferContentsResult {
  return {
    moved_content_ids: [firstId],
    content_id_watermark: 3,
    affected_libraries: [
      { library_id: sourceId, contents: [{ ...second, position: 0 }] },
      { library_id: targetId, contents: targetContents },
    ],
  };
}

function current(id = firstId) {
  return useContentDataStore.getState().contents.find((content) => content.id === id);
}

async function query(libraryId: typeof sourceId, contents: Content[]) {
  mockGetContents.mockResolvedValueOnce(contents);
  await refreshLibraryData(libraryId);
}

describe("batch transfer interleaved with current store actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    first = createContent({ id: firstId, library_id: sourceId, position: 1, text_value: "initial", tags: ["old"] });
    second = createContent({ id: secondId, library_id: sourceId, position: 2 });
    target = createContent({ id: targetContentId, library_id: targetId, position: 0 });
    useContentDataStore.setState({ contents: [first, second, target], selectedContentId: null, focusContentId: null });
    useSelectionStore.getState().clearSelection();
    useLibraryStore.getState().setLibraries([createLibrary({ id: sourceId }), createLibrary({ id: targetId })]);
  });

  it("keeps concurrent edits and added rows while applying committed move placement", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore
      .getState()
      .updateContent(firstId, {
        text_value: "edited",
        note_text: "note",
        tags: [],
        rapid_alias: "new-alias",
        is_starred: true,
        updated_at: 12,
      });
    const editedTimestamp = current()!.updated_at;
    const added = createContent({ id: newId, library_id: targetId, position: 0, text_value: "new" });
    useContentDataStore.getState().createContent(added);
    resolve(nativeResult());
    await pending;
    expect(current()).toMatchObject({
      id: firstId,
      library_id: targetId,
      position: 0,
      created_at: 10,
      updated_at: editedTimestamp,
      text_value: "edited",
      note_text: "note",
      rapid_alias: "new-alias",
      tags: [],
      is_starred: true,
    });
    expect(current(newId)).toEqual(added);
  });

  it("keeps acknowledged payload edits returned to their original values while the move receipt is pending", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore.getState().updateContent(firstId, { text_value: "intermediate", tags: ["intermediate"] });
    const captured = { ...current()!, library_id: targetId, position: 0, created_at: 10 };
    useContentDataStore.getState().updateContent(firstId, { text_value: first.text_value, tags: ["old"] });
    resolve(nativeResult([captured, target]));
    await pending;

    expect(current()).toMatchObject({ library_id: targetId, position: 0, text_value: first.text_value, tags: ["old"] });
  });

  it("preserves a new selection of the same moved ID", async () => {
    selectSingleContent(firstId, "content-list");
    const { pending, resolve } = startTransfer();
    selectSingleContent(firstId, "content-list");
    setContentFocusId(firstId);
    resolve(nativeResult());
    await pending;
    expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
    expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
    expect(useContentDataStore.getState().focusContentId).toBe(firstId);
  });

  it("preserves edits and selection in the microtask between data commit and selection coordination", async () => {
    selectSingleContent(firstId, "content-list");
    let queued = false;
    const unsubscribe = useContentDataStore.subscribe((state) => {
      if (queued || state.contents.find((content) => content.id === firstId)?.library_id !== targetId) return;
      queued = true;
      queueMicrotask(() => {
        useContentDataStore.getState().updateContent(firstId, { text_value: "edit after data commit" });
        selectSingleContent(firstId, "search-results");
        setContentFocusId(firstId);
      });
    });
    const { pending, resolve } = startTransfer();
    resolve(nativeResult());
    await pending;
    unsubscribe();

    expect(queued).toBe(true);
    expect(current()).toMatchObject({ library_id: targetId, text_value: "edit after data commit" });
    expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
    expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
    expect(useContentDataStore.getState().focusContentId).toBe(firstId);
  });

  it("does not revive a confirmed deletion and applies native capacity eviction without losing new selection", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore.getState().deleteContent(firstId);
    selectSingleContent(secondId, "content-list");
    resolve(nativeResult([{ ...first, library_id: targetId, position: 0 }]));
    await pending;
    expect(current()).toBeUndefined();
    expect(current(targetContentId)).toBeUndefined();
    expect(current(secondId)).toMatchObject({ position: 0 });
    expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
    expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
  });

  it("restores a moved row omitted by a source-only refresh rather than treating absence as deletion", async () => {
    const { pending, resolve } = startTransfer();
    await query(sourceId, [second]);
    resolve(nativeResult());
    await pending;
    expect(current()).toMatchObject({ library_id: targetId, position: 0 });
  });

  it("accepts a target query that proves a later creation evicted the moved row", async () => {
    const { pending, resolve } = startTransfer();
    const added = createContent({ id: newId, library_id: targetId, position: 0 });
    const retainedTarget = { ...target, position: 1 };
    await query(targetId, [added, retainedTarget]);
    resolve(nativeResult());
    await pending;

    expect(current()).toBeUndefined();
    expect(current(targetContentId)).toEqual(retainedTarget);
    expect(current(newId)).toEqual(added);
    expect(current(secondId)).toMatchObject({ library_id: sourceId });
  });

  it("keeps a subsequently queried move into a third library despite proven target absence", async () => {
    const thirdId = asLibraryId(3);
    useLibraryStore.getState().createLibrary(createLibrary({ id: thirdId }));
    const { pending, resolve } = startTransfer();
    const laterMove = { ...first, library_id: thirdId, position: 0, created_at: 20, updated_at: 20 };
    await query(thirdId, [laterMove]);
    const added = createContent({ id: newId, library_id: targetId });
    await query(targetId, [added, target]);
    selectSingleContent(firstId, "search-results");
    resolve(nativeResult());
    await pending;

    expect(current()).toEqual(laterMove);
    expect(current(newId)).toEqual(added);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
    expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
  });

  it("keeps a row queried back in its original library after proven target absence", async () => {
    const { pending, resolve } = startTransfer();
    const added = createContent({ id: newId, library_id: targetId });
    await query(targetId, [added, target]);
    const movedBack = { ...first, created_at: 20, updated_at: 20, note_text: "later native edit" };
    await query(sourceId, [movedBack, { ...second, position: 0 }]);
    selectSingleContent(firstId, "content-list");
    resolve(nativeResult());
    await pending;

    expect(current()).toEqual(movedBack);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
  });

  it("does not revive a confirmed later row deleted before the original move receipt", async () => {
    const { pending, resolve } = startTransfer();
    await query(targetId, [createContent({ id: newId, library_id: targetId }), target]);
    await query(sourceId, [{ ...first, created_at: 20, updated_at: 20 }, second]);
    useContentDataStore.getState().deleteContent(firstId);
    resolve(nativeResult());
    await pending;

    expect(current()).toBeUndefined();
  });

  it("does not treat a source query started before proven absence as later existence", async () => {
    const { pending, resolve } = startTransfer();
    let resolveSource!: (contents: Content[]) => void;
    mockGetContents.mockReturnValueOnce(new Promise<Content[]>((done) => (resolveSource = done)));
    const earlierRead = refreshLibraryData(sourceId);
    await query(targetId, [createContent({ id: newId, library_id: targetId }), target]);
    resolveSource([first, second]);
    await earlierRead;
    resolve(nativeResult());
    await pending;

    expect(current()).toBeUndefined();
  });

  it("does not preserve source placement when the observed absence predates the native batch", async () => {
    const { pending, resolve } = startTransfer();
    await query(targetId, [createContent({ id: newId, library_id: targetId }), target]);
    await query(sourceId, [{ ...first, created_at: 20, updated_at: 20 }, second]);
    resolve({ ...nativeResult(), content_id_watermark: 5 });
    await pending;

    expect(current()).toMatchObject({ library_id: targetId, position: 0, created_at: 10 });
  });

  it("does not treat local optimistic contents as proof that the moved row was evicted", async () => {
    const { pending, resolve } = startTransfer();
    const added = createContent({ id: newId, library_id: targetId, position: 0 });
    useContentDataStore.getState().setContents([second, added]);
    resolve(nativeResult());
    await pending;

    expect(current()).toMatchObject({ library_id: targetId });
    expect(current(newId)).toEqual(added);
  });

  it("keeps proven target absence when an older target response arrives afterwards", async () => {
    const { pending, resolve } = startTransfer();
    const added = createContent({ id: newId, library_id: targetId, position: 0 });
    await query(targetId, [added, target]);
    await query(targetId, [target]);
    resolve(nativeResult());
    await pending;

    expect(current()).toBeUndefined();
    expect(current(targetContentId)).toBeDefined();
  });

  it("rejects a stale target query whose new-looking row was allocated before the batch", async () => {
    const { pending, resolve } = startTransfer();
    const staleX = createContent({ id: newId, library_id: targetId, position: 0 });
    // X was queried, then a later Y evicted X before the batch evicted Y.
    await query(targetId, [staleX]);
    resolve({ ...nativeResult([{ ...first, library_id: targetId, position: 0 }]), content_id_watermark: 5 });
    await pending;

    expect(current()).toMatchObject({ library_id: targetId });
    expect(current(newId)).toBeUndefined();
    expect(useContentDataStore.getState().contents.filter((content) => content.library_id === targetId)).toEqual([
      expect.objectContaining({ id: firstId }),
    ]);
  });

  it("keeps native placement when a pre-batch creation falls back to a late local insertion", async () => {
    useContentDataStore.getState().setContents([first, second]);
    const { pending, resolve } = startTransfer();
    const created = createContent({ id: newId, library_id: targetId, position: 0, text_value: "created" });
    // Creation committed first; its query failed after the batch had shifted this row.
    const state = useContentDataStore.getState();
    state.setContents(insertContentWithPositionShift(state.contents, created));
    state.updateContent(newId, { note_text: "edited during transfer", tags: ["new-tag"] });
    resolve({
      ...nativeResult([
        { ...first, library_id: targetId, position: 0, created_at: 10 },
        { ...created, position: 1 },
      ]),
      content_id_watermark: newId,
    });
    await pending;

    expect(current()).toMatchObject({ library_id: targetId, position: 0 });
    expect(current(newId)).toMatchObject({
      library_id: targetId,
      position: 1,
      text_value: "created",
      note_text: "edited during transfer",
      tags: ["new-tag"],
    });
  });

  it("preserves placement already observed in the target even when it equals the original source position", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore
      .getState()
      .setContents([{ ...first, library_id: targetId, position: first.position, created_at: 11 }, second, target]);
    resolve(nativeResult());
    await pending;
    expect(current()).toMatchObject({ library_id: targetId, position: 1, created_at: 11 });
  });

  it("applies a late complete edit response without undoing the committed move", async () => {
    const editResponse = {
      ...first,
      text_value: "saved edit",
      note_text: "saved note",
      rapid_alias: "saved-alias",
      tags: ["saved-tag"],
      updated_at: 8,
    };
    const { pending, resolve } = startTransfer();
    resolve(nativeResult([{ ...editResponse, library_id: targetId, position: 0, created_at: 10, updated_at: 10 }]));
    await pending;

    // The native edit committed before the move, but its complete row arrived later.
    useContentDataStore.getState().updateContent(firstId, editResponse);

    expect(current()).toMatchObject({
      id: firstId,
      library_id: targetId,
      position: 0,
      created_at: 10,
      text_value: "saved edit",
      note_text: "saved note",
      rapid_alias: "saved-alias",
      tags: ["saved-tag"],
    });
  });

  it("applies a late complete thumbnail response without undoing target placement", async () => {
    first = {
      ...first,
      content_type: "url",
      text_value: null,
      url_value: "https://example.com",
      thumbnail_path: "old.png",
    };
    useContentDataStore.getState().setContents([first, second, target]);
    const thumbnailResponse = { ...first, thumbnail_path: "saved.png", updated_at: 8 };
    const { pending, resolve } = startTransfer();
    resolve(
      nativeResult([{ ...thumbnailResponse, library_id: targetId, position: 0, created_at: 10, updated_at: 10 }]),
    );
    await pending;
    useContentDataStore.getState().updateContent(firstId, thumbnailResponse);

    expect(current()).toMatchObject({
      id: firstId,
      library_id: targetId,
      position: 0,
      created_at: 10,
      url_value: "https://example.com",
      thumbnail_path: "saved.png",
    });
  });

  it("keeps the committed target row when the source library is cleared before the response arrives", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore.getState().removeContentsByLibrary(sourceId);
    resolve(nativeResult());
    await pending;
    expect(current()).toMatchObject({ library_id: targetId });
    expect(current(secondId)).toBeUndefined();
  });

  it("suppresses a cleared target snapshot while retaining content added after the clear", async () => {
    const { pending, resolve } = startTransfer();
    useContentDataStore.getState().removeContentsByLibrary(targetId);
    const added = createContent({ id: newId, library_id: targetId, position: 0 });
    useContentDataStore.getState().createContent(added);
    resolve(nativeResult());
    await pending;
    expect(current()).toBeUndefined();
    expect(current(targetContentId)).toBeUndefined();
    expect(current(newId)).toEqual(added);
    expect(current(secondId)).toMatchObject({ library_id: sourceId, position: 0 });
  });

  it("does not restore a library deleted during the transfer", async () => {
    const { pending, resolve } = startTransfer();
    useLibraryStore.getState().deleteLibrary(targetId);
    useContentDataStore.getState().removeContentsByLibrary(targetId);
    resolve(nativeResult());
    await pending;
    expect(useContentDataStore.getState().contents.every((content) => content.library_id !== targetId)).toBe(true);
  });

  it("leaves concurrent edits, deletions and selection intact when the atomic native operation fails", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pending, reject } = startTransfer();
    useContentDataStore.getState().updateContent(firstId, { text_value: "keep edit" });
    useContentDataStore.getState().deleteContent(targetContentId);
    selectSingleContent(secondId, "search-results");
    reject(new Error("missing row"));
    expect(await pending).toEqual({ ok: false, reason: "api-error", message: "missing row" });
    expect(current()).toMatchObject({ library_id: sourceId, text_value: "keep edit" });
    expect(current(targetContentId)).toBeUndefined();
    expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
    expect(useSelectionStore.getState().selectionScope).toBe("search-results");
    errorLog.mockRestore();
  });
});
