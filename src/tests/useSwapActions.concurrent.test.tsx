import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { createContent } from "./helpers/contentFactory";
import { useSwapActions, type UseSwapActionsInput } from "../hooks/useContentListActions/useSwapActions";
import { I18nProvider } from "../i18n/I18nProvider";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { asContentId, asLibraryId, type Content, type ContentId } from "../types";

const { mockPlaySound } = vi.hoisted(() => ({ mockPlaySound: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../utils/sound", () => ({ playSound: mockPlaySound }));

const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(I18nProvider, null, children);

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function content(id: number, position: number, libraryId = 1): Content {
  return createContent({ id: asContentId(id), position, library_id: asLibraryId(libraryId) });
}

function currentContent(id: number): Content | undefined {
  return useContentDataStore.getState().contents.find((item) => item.id === asContentId(id));
}

function setPlacement(id: number, placement: Partial<Pick<Content, "library_id" | "position">>): void {
  const store = useContentDataStore.getState();
  store.setContents(store.contents.map((item) => (item.id === asContentId(id) ? { ...item, ...placement } : item)));
}

function renderSwap(sourceIds: ContentId[], persistPositions: UseSwapActionsInput["persistPositions"]) {
  const contentById = new Map(useContentDataStore.getState().contents.map((item) => [item.id, item]));
  const hook = renderHook(
    () =>
      useSwapActions({
        scope: "content-list",
        contentById,
        orderedSelectedContentIds: sourceIds,
        resolveSwapSourceLibraryId: (ids, contents) => contents.get(ids[0])?.library_id ?? null,
        persistPositions,
      }),
    { wrapper },
  );
  act(() => hook.result.current.handleSwapActivate(sourceIds[0]));
  return hook;
}

function beginSwap(result: ReturnType<typeof renderSwap>["result"], targetId: number): Promise<void> {
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.handleSwapExecute(asContentId(targetId));
  });
  return pending;
}

async function failSwap(gate: ReturnType<typeof deferred>, pending: Promise<void>) {
  await act(async () => {
    gate.reject(new Error("position persistence failed"));
    await pending;
  });
}

describe("useSwapActions concurrent content changes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
    useContentUiStore.getState().clearSharedSwapContentIds();
    useUiPreferencesStore.setState({ contentSortMode: "manual" });
    useNotificationStore.getState().clear();
  });

  afterEach(() => vi.restoreAllMocks());

  it("rolls back single-swap positions while retaining payload edits, additions, deletions, and selection", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1), content(3, 2)]);
    const gate = deferred();
    const persistPositions = vi.fn(() => gate.promise);
    const { result } = renderSwap([asContentId(1)], persistPositions);
    const pending = beginSwap(result, 2);

    expect(persistPositions).toHaveBeenCalledWith(asLibraryId(1), [
      { id: asContentId(1), position: 1 },
      { id: asContentId(2), position: 0 },
    ]);

    const store = useContentDataStore.getState();
    store.updateContent(asContentId(1), { text_value: "saved during swap", is_starred: true, tags: ["edited"] });
    store.updateContent(asContentId(2), { note_text: "new note", rapid_alias: "new-alias" });
    store.deleteContent(asContentId(3));
    store.createContent(content(4, 9));
    store.setSelectedContentId(asContentId(4));
    const latestSource = currentContent(1)!;
    const latestTarget = currentContent(2)!;
    const added = currentContent(4)!;

    await failSwap(gate, pending);

    expect(useContentDataStore.getState().contents).toEqual([
      { ...latestSource, position: 0 },
      { ...latestTarget, position: 1 },
      added,
    ]);
    expect(useContentDataStore.getState().selectedContentId).toBe(asContentId(4));
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("preserves a later position update when the earlier single swap fails", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1)]);
    const gate = deferred();
    const { result } = renderSwap(
      [asContentId(1)],
      vi.fn(() => gate.promise),
    );
    const pending = beginSwap(result, 2);

    setPlacement(1, { position: 50 });
    const reordered = currentContent(1);
    await failSwap(gate, pending);

    expect(currentContent(1)).toEqual(reordered);
    expect(currentContent(2)?.position).toBe(1);
  });

  it.each([1, 2])("preserves content %i moved to another library while a single swap is pending", async (movedId) => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1)]);
    const gate = deferred();
    const { result } = renderSwap(
      [asContentId(1)],
      vi.fn(() => gate.promise),
    );
    const pending = beginSwap(result, 2);

    setPlacement(movedId, { library_id: asLibraryId(2) });
    const moved = currentContent(movedId);
    await failSwap(gate, pending);

    expect(currentContent(movedId)).toEqual(moved);
    expect(currentContent(movedId === 1 ? 2 : 1)?.position).toBe(movedId === 1 ? 1 : 0);
  });

  it("does not resurrect a deleted swap target after persistence fails", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1)]);
    const gate = deferred();
    const { result } = renderSwap(
      [asContentId(1)],
      vi.fn(() => gate.promise),
    );
    const pending = beginSwap(result, 2);

    useContentDataStore.getState().deleteContent(asContentId(2));
    useContentDataStore.getState().createContent(content(3, 8));
    await failSwap(gate, pending);

    expect(useContentDataStore.getState().contents).toEqual([content(1, 0), content(3, 8)]);
  });

  it("preserves a successfully persisted source library when the target library fails", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1, 2)]);
    const targetPersistence = deferred();
    const persistPositions = vi.fn<UseSwapActionsInput["persistPositions"]>((libraryId) =>
      libraryId === asLibraryId(1) ? Promise.resolve() : targetPersistence.promise,
    );
    const { result } = renderSwap([asContentId(1)], persistPositions);
    const pending = beginSwap(result, 2);

    expect(persistPositions.mock.calls).toEqual([
      [asLibraryId(1), [{ id: asContentId(1), position: 1 }]],
      [asLibraryId(2), [{ id: asContentId(2), position: 0 }]],
    ]);
    useContentDataStore.getState().updateContent(asContentId(1), { text_value: "saved source payload" });
    useContentDataStore.getState().updateContent(asContentId(2), { note_text: "saved target note" });
    const successfulSource = currentContent(1)!;
    const failedTarget = currentContent(2)!;

    await failSwap(targetPersistence, pending);

    expect(useContentDataStore.getState().contents).toEqual([successfulSource, { ...failedTarget, position: 1 }]);
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("waits for pending source persistence before rolling back a failed target library", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1, 2)]);
    const sourcePersistence = deferred();
    const targetPersistence = deferred();
    const persistPositions = vi.fn<UseSwapActionsInput["persistPositions"]>((libraryId) =>
      libraryId === asLibraryId(1) ? sourcePersistence.promise : targetPersistence.promise,
    );
    const { result } = renderSwap([asContentId(1)], persistPositions);
    const pending = beginSwap(result, 2);
    let completed = false;
    void pending.then(() => {
      completed = true;
    });
    const optimisticContents = useContentDataStore.getState().contents;

    await act(async () => {
      targetPersistence.reject(new Error("target persistence failed"));
      await Promise.resolve();
    });

    expect(completed).toBe(false);
    expect(useContentDataStore.getState().contents).toEqual(optimisticContents);
    expect(mockPlaySound).not.toHaveBeenCalled();

    await act(async () => {
      sourcePersistence.resolve();
      await pending;
    });

    expect(completed).toBe(true);
    expect(useContentDataStore.getState().contents).toEqual([content(1, 1), content(2, 1, 2)]);
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("persists source and target positions using their latest libraries despite a stale content map", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1)]);
    const persistPositions = vi.fn().mockResolvedValue(undefined);
    const { result } = renderSwap([asContentId(1)], persistPositions);

    setPlacement(1, { library_id: asLibraryId(4), position: 10 });
    setPlacement(2, { library_id: asLibraryId(5), position: 20 });
    await act(async () => {
      await result.current.handleSwapExecute(asContentId(2));
    });

    expect(persistPositions.mock.calls).toEqual([
      [asLibraryId(4), [{ id: asContentId(1), position: 20 }]],
      [asLibraryId(5), [{ id: asContentId(2), position: 10 }]],
    ]);
    expect(currentContent(1)).toMatchObject({ library_id: asLibraryId(4), position: 20 });
    expect(currentContent(2)).toMatchObject({ library_id: asLibraryId(5), position: 10 });
  });

  it.each([
    { initialTargetLibrary: 1, latestTargetLibrary: 2, allowed: true },
    { initialTargetLibrary: 2, latestTargetLibrary: 1, allowed: false },
  ])(
    "uses current libraries for the non-manual sort guard ($allowed)",
    async ({ initialTargetLibrary, latestTargetLibrary, allowed }) => {
      useUiPreferencesStore.setState({ contentSortMode: "content-type" });
      useContentDataStore.getState().setContents([content(1, 0), content(2, 1, initialTargetLibrary)]);
      const persistPositions = vi.fn().mockResolvedValue(undefined);
      const { result } = renderSwap([asContentId(1)], persistPositions);

      setPlacement(2, { library_id: asLibraryId(latestTargetLibrary) });
      await act(async () => {
        await result.current.handleSwapExecute(asContentId(2));
      });

      if (allowed) {
        expect(persistPositions.mock.calls).toEqual([
          [asLibraryId(1), [{ id: asContentId(1), position: 1 }]],
          [asLibraryId(2), [{ id: asContentId(2), position: 0 }]],
        ]);
        expect(currentContent(1)?.position).toBe(1);
        expect(currentContent(2)?.position).toBe(0);
      } else {
        expect(persistPositions).not.toHaveBeenCalled();
        expect(currentContent(1)?.position).toBe(0);
        expect(currentContent(2)?.position).toBe(1);
        expect(mockPlaySound).toHaveBeenCalledWith("/sounds/cancel-1.mp3");
      }
    },
  );

  it("rolls back only unchanged group-swap positions and preserves concurrent content changes", async () => {
    useContentDataStore
      .getState()
      .setContents([content(1, 0), content(2, 1), content(3, 2), content(4, 3), content(5, 0, 2)]);
    const gate = deferred();
    const persistPositions = vi.fn(() => gate.promise);
    const { result } = renderSwap([asContentId(1), asContentId(2)], persistPositions);
    const pending = beginSwap(result, 3);

    expect(persistPositions).toHaveBeenCalledWith(asLibraryId(1), [
      { id: asContentId(3), position: 0 },
      { id: asContentId(1), position: 1 },
      { id: asContentId(2), position: 2 },
    ]);
    const store = useContentDataStore.getState();
    store.updateContent(asContentId(1), { text_value: "saved group source", tags: ["new"] });
    setPlacement(2, { position: 40 });
    setPlacement(3, { library_id: asLibraryId(2) });
    store.deleteContent(asContentId(4));
    store.createContent(content(6, 8));
    const latestContents = useContentDataStore.getState().contents;

    await failSwap(gate, pending);

    expect(useContentDataStore.getState().contents).toEqual(
      latestContents.map((item) => (item.id === asContentId(1) ? { ...item, position: 0 } : item)),
    );
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("does not resurrect a deleted group-swap target when position persistence fails", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 1), content(3, 2)]);
    const gate = deferred();
    const { result } = renderSwap(
      [asContentId(1), asContentId(2)],
      vi.fn(() => gate.promise),
    );
    const pending = beginSwap(result, 3);

    useContentDataStore.getState().deleteContent(asContentId(3));
    await failSwap(gate, pending);

    expect(useContentDataStore.getState().contents).toEqual([content(1, 0), content(2, 1)]);
  });

  it("preserves a successfully persisted group library when another library fails", async () => {
    useContentDataStore.getState().setContents([content(1, 0), content(2, 0, 2), content(3, 1), content(4, 1, 2)]);
    const secondLibraryPersistence = deferred();
    const persistPositions = vi.fn<UseSwapActionsInput["persistPositions"]>((libraryId) =>
      libraryId === asLibraryId(1) ? Promise.resolve() : secondLibraryPersistence.promise,
    );
    const { result } = renderSwap([asContentId(1), asContentId(2)], persistPositions);
    const pending = beginSwap(result, 3);

    expect(persistPositions.mock.calls).toEqual([
      [
        asLibraryId(1),
        [
          { id: asContentId(3), position: 0 },
          { id: asContentId(1), position: 1 },
        ],
      ],
      [asLibraryId(2), [{ id: asContentId(4), position: 0 }]],
    ]);
    useContentDataStore.getState().updateContent(asContentId(1), { text_value: "saved group source" });
    useContentDataStore.getState().updateContent(asContentId(4), { note_text: "saved second-library note" });
    const optimisticContents = useContentDataStore.getState().contents;

    await failSwap(secondLibraryPersistence, pending);

    expect(useContentDataStore.getState().contents).toEqual(
      optimisticContents.map((item) => (item.id === asContentId(4) ? { ...item, position: 1 } : item)),
    );
    expect(mockPlaySound).not.toHaveBeenCalled();
  });
});
