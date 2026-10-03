import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useStarActions } from "../hooks/useContentListActions/useStarActions";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { asContentId, asLibraryId } from "../types";
import type { Content, ContentId } from "../types";
import { createContent } from "./helpers/contentFactory";

const mocks = vi.hoisted(() => ({ setContentStarred: vi.fn(), getContentsBulk: vi.fn(), playSound: vi.fn() }));

vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  setContentStarred: mocks.setContentStarred,
  getContentsBulk: mocks.getContentsBulk,
}));
vi.mock("../i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../utils/sound", () => ({ playSound: mocks.playSound }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderActions(contents: Content[], persistPositions = vi.fn().mockResolvedValue(undefined)) {
  const contentIds = contents.map((content) => content.id);
  const { result } = renderHook(() =>
    useStarActions({
      scope: "content-list",
      contentById: new Map(contents.map((content) => [content.id, content])),
      orderedSelectedContentIdsRef: { current: [] } as React.RefObject<ContentId[]>,
      orderedVisibleContentIdsRef: { current: contentIds } as React.RefObject<ContentId[]>,
      persistPositions,
    }),
  );
  return { result, persistPositions };
}

const mouseEvent = () => ({ stopPropagation: vi.fn() }) as unknown as React.MouseEvent;

describe("useStarActions concurrent content changes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
    useSelectionStore.getState().clearSelection();
  });

  afterEach(() => vi.restoreAllMocks());

  it("patches confirmed star fields into the latest row and reorders its current library", async () => {
    const target = createContent({ id: asContentId(1), position: 1 });
    const sourceNeighbor = createContent({ id: asContentId(2), position: 0 });
    const destinationNeighbor = createContent({ id: asContentId(3), library_id: asLibraryId(2), position: 0 });
    const contents = [target, sourceNeighbor, destinationNeighbor];
    useContentDataStore.setState({ contents });
    const update = deferred<Content>();
    mocks.setContentStarred.mockReturnValue(update.promise);
    const { result, persistPositions } = renderActions(contents);

    let operation!: Promise<void>;
    act(() => {
      operation = result.current.handleToggleStar(target.id, mouseEvent());
    });
    const latestTarget = {
      ...target,
      library_id: asLibraryId(2),
      position: 4,
      text_value: "new text",
      note_text: "new note",
      rapid_alias: "new-alias",
      tags: ["new-tag"],
    };
    const added = createContent({ id: asContentId(4), library_id: asLibraryId(3), text_value: "created during star" });
    useContentDataStore.getState().setContents([latestTarget, destinationNeighbor, added]);
    useContentDataStore.getState().setSelectedContentId(added.id);

    await act(async () => {
      update.resolve({ ...target, is_starred: true, updated_at: 99, text_value: "stale response" });
      await operation;
    });

    expect(useContentDataStore.getState().contents).toEqual(
      expect.arrayContaining([
        { ...latestTarget, position: 0, is_starred: true, updated_at: 99 },
        { ...destinationNeighbor, position: 1 },
        added,
      ]),
    );
    expect(useContentDataStore.getState().contents).toHaveLength(3);
    expect(useContentDataStore.getState().selectedContentId).toBe(added.id);
    expect(persistPositions).toHaveBeenCalledExactlyOnceWith(asLibraryId(2), [
      { id: target.id, position: 0 },
      { id: destinationNeighbor.id, position: 1 },
    ]);
  });

  it("accepts a move observed by the native star response while preserving a concurrent payload edit", async () => {
    const target = createContent({ id: asContentId(1), position: 0 });
    const destinationNeighbor = createContent({ id: asContentId(2), library_id: asLibraryId(2), position: 0 });
    const contents = [target, destinationNeighbor];
    useContentDataStore.setState({ contents });
    const update = deferred<Content>();
    mocks.setContentStarred.mockReturnValue(update.promise);
    const { result, persistPositions } = renderActions(contents);

    let operation!: Promise<void>;
    act(() => {
      operation = result.current.handleToggleStar(target.id, mouseEvent());
    });
    const edited = { ...target, text_value: "edited while move result is pending", tags: ["latest"] };
    useContentDataStore.getState().setContents([edited, destinationNeighbor]);

    await act(async () => {
      update.resolve({
        ...target,
        library_id: asLibraryId(2),
        position: 1,
        created_at: 77,
        is_starred: true,
        updated_at: 99,
        text_value: "older native payload",
      });
      await operation;
    });

    expect(useContentDataStore.getState().contents.find((content) => content.id === target.id)).toEqual({
      ...edited,
      library_id: asLibraryId(2),
      position: 0,
      created_at: 77,
      is_starred: true,
      updated_at: 99,
    });
    expect(persistPositions).toHaveBeenCalledExactlyOnceWith(asLibraryId(2), [
      { id: target.id, position: 0 },
      { id: destinationNeighbor.id, position: 1 },
    ]);
  });

  it("does not recreate a row deleted while its star command is pending", async () => {
    const target = createContent({ id: asContentId(1), position: 1 });
    const survivor = createContent({ id: asContentId(2), position: 0 });
    useContentDataStore.setState({ contents: [target, survivor] });
    const update = deferred<Content>();
    mocks.setContentStarred.mockReturnValue(update.promise);
    const { result, persistPositions } = renderActions([target, survivor]);

    let operation!: Promise<void>;
    act(() => {
      operation = result.current.handleToggleStar(target.id, mouseEvent());
    });
    useContentDataStore.getState().deleteContent(target.id);
    useContentDataStore.getState().setSelectedContentId(survivor.id);

    await act(async () => {
      update.resolve({ ...target, is_starred: true, updated_at: 99 });
      await operation;
    });

    expect(useContentDataStore.getState().contents).toEqual([survivor]);
    expect(useContentDataStore.getState().selectedContentId).toBe(survivor.id);
    expect(persistPositions).not.toHaveBeenCalled();
  });

  it("preserves confirmed stars and concurrent data when a later star command fails", async () => {
    const first = createContent({ id: asContentId(1), position: 0 });
    const second = createContent({ id: asContentId(2), position: 1 });
    useContentDataStore.setState({ contents: [first, second] });
    const firstUpdate = deferred<Content>();
    const secondUpdate = deferred<Content>();
    mocks.setContentStarred.mockReturnValueOnce(firstUpdate.promise).mockReturnValueOnce(secondUpdate.promise);
    const { result, persistPositions } = renderActions([first, second]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    let operation!: Promise<void>;
    act(() => {
      operation = result.current.handleToggleStar(first.id, mouseEvent(), [first.id, second.id]);
    });
    await act(async () => {
      firstUpdate.resolve({ ...first, is_starred: true, updated_at: 99 });
      await Promise.resolve();
    });
    expect(useContentDataStore.getState().contents.find((content) => content.id === first.id)?.is_starred).toBe(true);
    const confirmedFirst = useContentDataStore.getState().contents.find((content) => content.id === first.id)!;
    const edited = { ...confirmedFirst, library_id: asLibraryId(2), text_value: "edited after confirmation" };
    const added = createContent({ id: asContentId(3), position: 2 });
    useContentDataStore.getState().setContents([edited, added]);

    await act(async () => {
      secondUpdate.reject(new Error("later star failed"));
      await operation;
    });

    expect(useContentDataStore.getState().contents).toEqual([edited, added]);
    expect(mocks.getContentsBulk).not.toHaveBeenCalled();
    expect(persistPositions).not.toHaveBeenCalled();
    expect(result.current.updatingStarIds.size).toBe(0);
    log.mockRestore();
  });

  it("rolls back only unchanged optimistic positions after persistence fails", async () => {
    const first = createContent({ id: asContentId(1), position: 0 });
    const second = createContent({ id: asContentId(2), position: 1 });
    const target = createContent({ id: asContentId(3), position: 2 });
    const deleted = createContent({ id: asContentId(4), position: 3 });
    const contents = [first, second, target, deleted];
    useContentDataStore.setState({ contents });
    mocks.setContentStarred.mockResolvedValue({ ...target, is_starred: true, updated_at: 99 });
    const persist = deferred<void>();
    const persistPositions = vi.fn().mockReturnValue(persist.promise);
    const { result } = renderActions(contents, persistPositions);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    let operation!: Promise<void>;
    await act(async () => {
      operation = result.current.handleToggleStar(target.id, mouseEvent());
      await Promise.resolve();
    });
    expect(persistPositions).toHaveBeenCalled();
    const optimistic = useContentDataStore.getState().contents;
    const editedFirst = {
      ...optimistic.find((content) => content.id === first.id)!,
      text_value: "edited while saving",
    };
    const reorderedSecond = { ...optimistic.find((content) => content.id === second.id)!, position: 12 };
    const movedTarget = { ...optimistic.find((content) => content.id === target.id)!, library_id: asLibraryId(2) };
    const added = createContent({ id: asContentId(5), text_value: "new content", position: 10 });
    useContentDataStore.getState().setContents([editedFirst, reorderedSecond, movedTarget, added]);

    await act(async () => {
      persist.reject(new Error("positions failed"));
      await operation;
    });

    expect(useContentDataStore.getState().contents).toEqual([
      { ...editedFirst, position: first.position },
      reorderedSecond,
      movedTarget,
      added,
    ]);
    expect(movedTarget.is_starred).toBe(true);
    expect(mocks.getContentsBulk).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("keeps a successful library reorder when another library position update fails", async () => {
    const firstTarget = createContent({ id: asContentId(1), position: 1 });
    const firstNeighbor = createContent({ id: asContentId(2), position: 0 });
    const secondTarget = createContent({ id: asContentId(3), library_id: asLibraryId(2), position: 1 });
    const secondNeighbor = createContent({ id: asContentId(4), library_id: asLibraryId(2), position: 0 });
    const contents = [firstTarget, firstNeighbor, secondTarget, secondNeighbor];
    useContentDataStore.setState({ contents });
    mocks.setContentStarred.mockImplementation((id: ContentId) =>
      Promise.resolve({ ...contents.find((content) => content.id === id)!, is_starred: true, updated_at: 99 }),
    );
    const persistPositions = vi.fn((libraryId) =>
      libraryId === asLibraryId(1) ? Promise.resolve() : Promise.reject(new Error("second library failed")),
    );
    const { result } = renderActions(contents, persistPositions);
    vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      await result.current.handleToggleStar(firstTarget.id, mouseEvent(), [firstTarget.id, secondTarget.id]);
    });

    const current = new Map(useContentDataStore.getState().contents.map((content) => [content.id, content]));
    expect(current.get(firstTarget.id)).toMatchObject({ position: 0, is_starred: true, updated_at: 99 });
    expect(current.get(firstNeighbor.id)?.position).toBe(1);
    expect(current.get(secondTarget.id)).toMatchObject({ position: 1, is_starred: true, updated_at: 99 });
    expect(current.get(secondNeighbor.id)?.position).toBe(0);
    expect(persistPositions).toHaveBeenCalledTimes(2);
  });

  it("waits for every library before rolling back a failed reorder", async () => {
    const firstTarget = createContent({ id: asContentId(1), position: 1 });
    const firstNeighbor = createContent({ id: asContentId(2), position: 0 });
    const secondTarget = createContent({ id: asContentId(3), library_id: asLibraryId(2), position: 1 });
    const secondNeighbor = createContent({ id: asContentId(4), library_id: asLibraryId(2), position: 0 });
    const contents = [firstTarget, firstNeighbor, secondTarget, secondNeighbor];
    useContentDataStore.setState({ contents });
    mocks.setContentStarred.mockImplementation((id: ContentId) =>
      Promise.resolve({ ...contents.find((content) => content.id === id)!, is_starred: true, updated_at: 99 }),
    );
    const pendingLibrary = deferred<void>();
    const persistPositions = vi.fn((libraryId) =>
      libraryId === asLibraryId(1) ? Promise.reject(new Error("first library failed")) : pendingLibrary.promise,
    );
    const { result } = renderActions(contents, persistPositions);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let finished = false;
    let operation!: Promise<void>;

    await act(async () => {
      operation = result.current
        .handleToggleStar(firstTarget.id, mouseEvent(), [firstTarget.id, secondTarget.id])
        .then(() => {
          finished = true;
        });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(persistPositions).toHaveBeenCalledTimes(2);
    expect(finished).toBe(false);
    expect(result.current.updatingStarIds.size).toBe(2);
    const optimistic = new Map(useContentDataStore.getState().contents.map((content) => [content.id, content]));
    expect(optimistic.get(firstTarget.id)?.position).toBe(0);
    expect(optimistic.get(firstNeighbor.id)?.position).toBe(1);
    expect(optimistic.get(secondTarget.id)?.position).toBe(0);
    expect(optimistic.get(secondNeighbor.id)?.position).toBe(1);

    await act(async () => {
      pendingLibrary.resolve(undefined);
      await operation;
    });

    const current = new Map(useContentDataStore.getState().contents.map((content) => [content.id, content]));
    expect(current.get(firstTarget.id)?.position).toBe(1);
    expect(current.get(firstNeighbor.id)?.position).toBe(0);
    expect(current.get(secondTarget.id)?.position).toBe(0);
    expect(current.get(secondNeighbor.id)?.position).toBe(1);
    expect(finished).toBe(true);
    expect(result.current.updatingStarIds.size).toBe(0);
  });
});
