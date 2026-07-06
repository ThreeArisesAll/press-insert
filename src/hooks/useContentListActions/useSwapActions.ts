/**
 * ## useSwapActions
 *
 * Manages swap (reorder) interactions on content lists.
 *
 * Supports three movement modes:
 * * **Single-item swap** — one item is repositioned within its library.
 * * **Multi-item group move within a library** — selected items move to a new
 *   position together.
 * * **Cross-library move** — selected items move from one library to another,
 *   with positions recalculated in both source and destination libraries.
 *
 * Swap mode is activated by clicking a swap button or pressing the swap
 * keyboard shortcut (Cmd/Ctrl+S). The shortcut is only honored in `manual`
 * sort mode; switching to a non-manual sort mode automatically clears swap
 * state. While active, clicking a target item executes the move.
 * Swap state is synced with `sharedSwapContentIds` in the content UI store for
 * coordination with the quick-insert panel.
 *
 * @param input - {@link UseSwapActionsInput}
 * @returns {@link UseSwapActionsReturn}
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Content, ContentId, LibraryId } from "../../types";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useContentUiStore } from "../../store/useContentStore";
import { useContentSortMode } from "../../store/useUiPreferencesStore";
import { useExternalDialogRegistration } from "../useExternalDialogRegistration";
import { computeSingleItemSwap } from "../../utils/contentReorder";
import { playSound } from "../../utils/sound";

export interface UseSwapActionsInput {
  scope: "content-list" | "search-results";
  contentById: Map<ContentId, Content>;
  libraryId: LibraryId | null;
  orderedSelectedContentIds: ContentId[];
  resolveSwapSourceLibraryId: (newIds: ContentId[], contentById: Map<ContentId, Content>) => LibraryId | null;
  persistPositions: (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) => Promise<void>;
  persistPositionsByLibrary: (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => Promise<void>;
}

export interface UseSwapActionsReturn {
  handleSwapActivate: (contentId: ContentId) => void;
  handleSwapExecute: (targetContentId: ContentId) => Promise<void>;
  swapSourceContentIds: ContentId[];
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<ContentId[]>>;
}

export function useSwapActions(input: UseSwapActionsInput): UseSwapActionsReturn {
  const {
    scope,
    contentById,
    libraryId,
    orderedSelectedContentIds,
    resolveSwapSourceLibraryId,
    persistPositions,
    persistPositionsByLibrary,
  } = input;

  const contentSortMode = useContentSortMode();
  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);

  const [swapSourceContentIds, setSwapSourceContentIds] = useState<ContentId[]>([]);

  // ============================================================
  // Swap activation
  // ============================================================

  const handleSwapActivate = useCallback(
    (contentId: ContentId) => {
      const currentSwapIds = swapSourceContentIds;
      let newIds: ContentId[];
      // If clicked card is in the current multi-selection, treat entire selection as source group
      if (orderedSelectedContentIds.length > 1 && orderedSelectedContentIds.includes(contentId)) {
        newIds =
          (
            currentSwapIds.length === orderedSelectedContentIds.length &&
            orderedSelectedContentIds.every((id) => currentSwapIds.includes(id))
          ) ?
            []
          : [...orderedSelectedContentIds];
      } else {
        newIds = currentSwapIds.includes(contentId) && currentSwapIds.length === 1 ? [] : [contentId];
      }
      setSwapSourceContentIds(newIds);

      // Sync to shared store for LibraryList cross-library move
      if (newIds.length > 0) {
        const sourceLibraryId = resolveSwapSourceLibraryId(newIds, contentById);
        useContentUiStore.getState().setSharedSwapContentIds(newIds, sourceLibraryId);
      } else {
        useContentUiStore.getState().clearSharedSwapContentIds();
      }
    },
    [orderedSelectedContentIds, swapSourceContentIds, contentById, resolveSwapSourceLibraryId],
  );

  // ============================================================
  // Swap execution
  // ============================================================

  const handleSwapExecute = useCallback(
    async (targetContentId: ContentId) => {
      const sourceIds = swapSourceContentIds;
      if (sourceIds.length === 0) return;

      const targetContent = contentById.get(targetContentId);
      if (!targetContent) return;
      // Can't swap/move onto a target that's in the source group
      if (sourceIds.includes(targetContentId)) return;

      const allContents = useContentDataStore.getState().contents;

      if (sourceIds.length === 1) {
        // Single item swap: exchange positions
        const swapResult = computeSingleItemSwap(sourceIds[0], targetContentId, allContents);
        if (!swapResult) return;

        const currentContents = allContents;
        useContentDataStore.getState().setContents(swapResult.updated);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();

        try {
          const sourceContent = contentById.get(sourceIds[0]);
          const targetContent = contentById.get(targetContentId);
          if (!sourceContent || !targetContent) return;

          const sourceLibId = sourceContent.library_id;
          const targetLibId = targetContent.library_id;
          if (sourceLibId === targetLibId) {
            await persistPositions(sourceLibId, swapResult.positions);
          } else {
            // Cross-library single swap
            await Promise.all([
              persistPositions(sourceLibId, [{ id: sourceIds[0], position: swapResult.positions[0].position }]),
              persistPositions(targetLibId, [{ id: targetContentId, position: swapResult.positions[1].position }]),
            ]);
          }
          if (scope === "content-list") {
            playSound("/sounds/success-3.mp3");
          }
        } catch (error) {
          console.error(`Failed to persist content swap from ${scope}:`, error);
          useContentDataStore.getState().setContents(currentContents);
        }
        return;
      }

      // Multi-item group move: place all source items after the target
      const sourceContents = sourceIds
        .map((id) => allContents.find((c) => c.id === id))
        .filter((c): c is Content => c != null)
        .sort((a, b) => a.position - b.position);

      if (sourceContents.length === 0) return;

      const nonSourceIds = new Set(sourceIds);

      if (libraryId !== null) {
        // Single-library mode (ContentList)
        const scopedContents = allContents.filter((c) => c.library_id === libraryId);
        const nonSourceItems = scopedContents
          .filter((c) => !nonSourceIds.has(c.id))
          .sort((a, b) => a.position - b.position);

        const rebuild: { id: ContentId; position: number }[] = [];
        let pos = 0;
        for (const item of nonSourceItems) {
          rebuild.push({ id: item.id, position: pos++ });
          if (item.id === targetContentId) {
            for (const src of sourceContents) {
              rebuild.push({ id: src.id, position: pos++ });
            }
          }
        }

        const positionMap = new Map(rebuild.map((r) => [r.id, r.position]));
        const updatedScopedContents = scopedContents.map((c) => {
          const nextPos = positionMap.get(c.id);
          return nextPos != null ? { ...c, position: nextPos } : c;
        });

        const otherContents = allContents.filter((c) => c.library_id !== libraryId);
        useContentDataStore.getState().setContents([...otherContents, ...updatedScopedContents]);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();

        try {
          const changes = rebuild.filter((r) => {
            const original = scopedContents.find((c) => c.id === r.id);
            return original && original.position !== r.position;
          });
          await persistPositions(libraryId, changes);
          if (scope === "content-list") {
            playSound("/sounds/success-3.mp3");
          }
        } catch (error) {
          console.error(`Failed to persist group move from ${scope}:`, error);
          useContentDataStore.getState().setContents(allContents);
        }
      } else {
        // Cross-library mode (SearchResultsList)
        const sourceByLibrary = new Map<LibraryId, typeof sourceContents>();
        for (const src of sourceContents) {
          const group = sourceByLibrary.get(src.library_id) || [];
          group.push(src);
          sourceByLibrary.set(src.library_id, group);
        }

        const targetInAllContents = allContents.find((c) => c.id === targetContentId);
        if (!targetInAllContents) return;

        const targetLibraryId = targetInAllContents.library_id;
        let updatedScoped: Content[] | undefined;

        for (const [sourceLibId, libSourceContents] of sourceByLibrary) {
          const scopedContents = allContents.filter((c) => c.library_id === sourceLibId);
          const libNonSourceItems = scopedContents
            .filter((c) => !nonSourceIds.has(c.id))
            .sort((a, b) => a.position - b.position);

          const rebuild: { id: ContentId; position: number }[] = [];
          let pos = 0;
          for (const item of libNonSourceItems) {
            rebuild.push({ id: item.id, position: pos++ });
            if (sourceLibId === targetLibraryId && item.id === targetContentId) {
              for (const src of libSourceContents) {
                rebuild.push({ id: src.id, position: pos++ });
              }
            }
          }

          for (const r of rebuild) {
            const original = allContents.find((c) => c.id === r.id);
            if (original) {
              if (!updatedScoped) updatedScoped = [];
              updatedScoped.push({ ...original, position: r.position });
            }
          }
        }

        if (!updatedScoped) return;

        const updatedContents = allContents.map((c) => {
          const next = updatedScoped!.find((u) => u.id === c.id);
          return next || c;
        });

        const originalContents = allContents;
        useContentDataStore.getState().setContents(updatedContents);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();

        try {
          const libraries = new Map<LibraryId, { id: ContentId; position: number }[]>();
          for (const u of updatedScoped) {
            const original = allContents.find((c) => c.id === u.id);
            if (!original || original.position === u.position) continue;
            const lib = libraries.get(original.library_id) || [];
            lib.push({ id: u.id, position: u.position });
            libraries.set(original.library_id, lib);
          }
          await persistPositionsByLibrary(libraries);
        } catch (error) {
          console.error(`Failed to persist group move from ${scope}:`, error);
          useContentDataStore.getState().setContents(originalContents);
        }
      }
    },
    [swapSourceContentIds, contentById, libraryId, scope, persistPositions, persistPositionsByLibrary],
  );

  // ============================================================
  // Swap state sync effects
  // ============================================================

  useExternalDialogRegistration(swapSourceContentIds.length > 0);

  // Clear swap state when sort mode changes
  useEffect(() => {
    if (swapSourceContentIds.length > 0) {
      setSwapSourceContentIds([]);
      useContentUiStore.getState().clearSharedSwapContentIds();
    }
  }, [contentSortMode]);

  // Sync from shared store back to local state when swap mode is ended externally
  const swapSourceContentIdsRef = useRef(swapSourceContentIds);
  swapSourceContentIdsRef.current = swapSourceContentIds;
  useEffect(() => {
    if (sharedSwapContentIds.length === 0 && swapSourceContentIdsRef.current.length > 0) {
      setSwapSourceContentIds([]);
    }
  }, [sharedSwapContentIds]);

  // Activate swap position mode in response to the global Cmd/Ctrl + S shortcut
  const handleSwapActivateRef = useRef(handleSwapActivate);
  const orderedSelectedContentIdsForShortcutRef = useRef(orderedSelectedContentIds);
  const contentSortModeRef = useRef(contentSortMode);
  handleSwapActivateRef.current = handleSwapActivate;
  orderedSelectedContentIdsForShortcutRef.current = orderedSelectedContentIds;
  contentSortModeRef.current = contentSortMode;
  useEffect(() => {
    const handleActivateSwapShortcut = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail;
      if (detail?.source !== scope) {
        return;
      }
      // Swap position is only available in manual sort mode
      if (contentSortModeRef.current !== "manual") {
        return;
      }
      const currentSelectedIds = orderedSelectedContentIdsForShortcutRef.current;
      if (currentSelectedIds.length === 0) {
        return;
      }
      handleSwapActivateRef.current(currentSelectedIds[0]);
    };

    window.addEventListener("content-list:activate-swap", handleActivateSwapShortcut);
    return () => {
      window.removeEventListener("content-list:activate-swap", handleActivateSwapShortcut);
    };
  }, [scope]);

  return { handleSwapActivate, handleSwapExecute, swapSourceContentIds, setSwapSourceContentIds };
}
