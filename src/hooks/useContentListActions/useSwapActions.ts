import { useCallback, useEffect, useRef, useState } from "react";
import { Content, ContentId, LibraryId } from "../../types";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useContentUiStore, useNotificationStore } from "../../store";
import { useContentSortMode } from "../../store/useUiPreferencesStore";
import { useExternalDialogRegistration } from "../useExternalDialogRegistration";
import { useI18n } from "../../i18n";
import { computeSingleItemSwap, resolveSwapSourceStarred } from "../../utils/contentReorder";
import { playSound } from "../../utils/sound";

export interface UseSwapActionsInput {
  scope: "content-list" | "search-results";
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  resolveSwapSourceLibraryId: (newIds: ContentId[], contentById: Map<ContentId, Content>) => LibraryId | null;
  persistPositions: (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) => Promise<void>;
}

export interface UseSwapActionsReturn {
  handleSwapActivate: (contentId: ContentId) => void;
  handleSwapExecute: (targetContentId: ContentId) => Promise<void>;
  handleDragDropReorder: (sourceIds: ContentId[], targetContentId: ContentId) => Promise<void>;
  swapSourceContentIds: ContentId[];
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<ContentId[]>>;
}

export function useSwapActions(input: UseSwapActionsInput): UseSwapActionsReturn {
  const { scope, contentById, orderedSelectedContentIds, resolveSwapSourceLibraryId, persistPositions } = input;

  const { t } = useI18n();
  const contentSortMode = useContentSortMode();
  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);

  const [swapSourceContentIds, setSwapSourceContentIds] = useState<ContentId[]>([]);

  const handleSwapActivate = useCallback(
    (contentId: ContentId) => {
      const currentSwapIds = swapSourceContentIds;
      let newIds: ContentId[];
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

      if (newIds.length > 0) {
        const sourceLibraryId = resolveSwapSourceLibraryId(newIds, contentById);
        useContentUiStore.getState().setSharedSwapContentIds(newIds, sourceLibraryId);
      } else {
        useContentUiStore.getState().clearSharedSwapContentIds();
      }
    },
    [orderedSelectedContentIds, swapSourceContentIds, contentById, resolveSwapSourceLibraryId],
  );

  const executeReorder = useCallback(
    async (sourceIds: ContentId[], targetContentId: ContentId, options?: { clearSwapState?: boolean }) => {
      if (sourceIds.length === 0) return;

      const targetContent = contentById.get(targetContentId);
      if (!targetContent) return;
      if (sourceIds.includes(targetContentId)) return;

      // Non-manual sort: within-library position swap is meaningless (positions are
      // sort-determined). Only cross-library move is allowed in other sort modes.
      if (
        contentSortMode !== "manual" &&
        sourceIds.every((id) => contentById.get(id)?.library_id === targetContent.library_id)
      ) {
        playSound("/sounds/cancel-1.mp3");
        useNotificationStore.getState().enqueue({ message: t("contentItem.swapSameLibraryDisabled"), type: "error" });
        return;
      }

      const allContents = useContentDataStore.getState().contents;
      const contentMap = new Map(allContents.map((c) => [c.id, c]));

      if (sourceIds.length === 1) {
        const swapResult = computeSingleItemSwap(sourceIds[0], targetContentId, allContents);
        if (!swapResult) return;

        useContentDataStore.getState().setContents(swapResult.updated);
        if (options?.clearSwapState) {
          setSwapSourceContentIds([]);
          useContentUiStore.getState().clearSharedSwapContentIds();
        }

        try {
          const sourceContent = contentById.get(sourceIds[0]);
          if (!sourceContent) return;

          const sourceLibId = sourceContent.library_id;
          const targetLibId = targetContent.library_id;
          if (sourceLibId === targetLibId) {
            await persistPositions(sourceLibId, swapResult.positions);
          } else {
            await Promise.all([
              persistPositions(sourceLibId, [{ id: sourceIds[0], position: swapResult.positions[0].position }]),
              persistPositions(targetLibId, [{ id: targetContentId, position: swapResult.positions[1].position }]),
            ]);
          }
          playSound("/sounds/success-3.mp3");
        } catch (error) {
          console.error(`Failed to persist content swap from ${scope}:`, error);
          useContentDataStore.getState().setContents(allContents);
        }
        return;
      }

      const sourceContents = sourceIds
        .map((id) => contentMap.get(id))
        .filter((c): c is Content => c != null)
        .sort((a, b) => a.position - b.position);

      if (sourceContents.length === 0) return;

      const nonSourceIds = new Set(sourceIds);
      const targetLibraryId = targetContent.library_id;

      const sourceByLibrary = new Map<LibraryId, Content[]>();
      for (const src of sourceContents) {
        const group = sourceByLibrary.get(src.library_id) || [];
        group.push(src);
        sourceByLibrary.set(src.library_id, group);
      }

      const allRebuilds: { id: ContentId; position: number; library_id: LibraryId }[] = [];
      for (const [sourceLibId, libSourceContents] of sourceByLibrary) {
        const libNonSourceItems = allContents
          .filter((c) => c.library_id === sourceLibId && !nonSourceIds.has(c.id))
          .sort((a, b) => a.position - b.position);

        let pos = 0;
        for (const item of libNonSourceItems) {
          allRebuilds.push({ id: item.id, position: pos++, library_id: sourceLibId });
          if (sourceLibId === targetLibraryId && item.id === targetContentId) {
            for (const src of libSourceContents) {
              allRebuilds.push({ id: src.id, position: pos++, library_id: sourceLibId });
            }
          }
        }
      }

      const positionMap = new Map(allRebuilds.map((r) => [r.id, r.position]));
      const updatedContents = allContents.map((c) => {
        const nextPos = positionMap.get(c.id);
        return nextPos != null ? { ...c, position: nextPos } : c;
      });

      useContentDataStore.getState().setContents(updatedContents);
      if (options?.clearSwapState) {
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();
      }

      try {
        const libraries = new Map<LibraryId, { id: ContentId; position: number }[]>();
        for (const r of allRebuilds) {
          const original = contentMap.get(r.id);
          if (!original || original.position === r.position) continue;
          const lib = libraries.get(r.library_id) || [];
          lib.push({ id: r.id, position: r.position });
          libraries.set(r.library_id, lib);
        }
        await Promise.all([...libraries.entries()].map(([lib, pos]) => persistPositions(lib, pos)));
        playSound("/sounds/success-3.mp3");
      } catch (error) {
        console.error(`Failed to persist group move from ${scope}:`, error);
        useContentDataStore.getState().setContents(allContents);
      }
    },
    [contentById, scope, persistPositions, contentSortMode, t],
  );

  const handleSwapExecute = useCallback(
    async (targetContentId: ContentId) => {
      await executeReorder(swapSourceContentIds, targetContentId, { clearSwapState: true });
    },
    [executeReorder, swapSourceContentIds],
  );

  const handleDragDropReorder = useCallback(
    async (sourceIds: ContentId[], targetContentId: ContentId) => {
      const targetContent = contentById.get(targetContentId);
      if (!targetContent || sourceIds.length === 0 || sourceIds.includes(targetContentId)) return;

      const sourceStarred = resolveSwapSourceStarred(sourceIds, contentById);
      if (sourceStarred !== null && targetContent.is_starred !== sourceStarred) {
        playSound("/sounds/cancel-1.mp3");
        useNotificationStore.getState().enqueue({ message: t("contentItem.swapCrossGroupDisabled"), type: "error" });
        return;
      }

      await executeReorder(sourceIds, targetContentId, { clearSwapState: false });
    },
    [contentById, executeReorder, t],
  );
  useExternalDialogRegistration(swapSourceContentIds.length > 0);

  useEffect(() => {
    if (swapSourceContentIds.length > 0) {
      setSwapSourceContentIds([]);
      useContentUiStore.getState().clearSharedSwapContentIds();
    }
  }, [contentSortMode]);

  const swapSourceContentIdsRef = useRef(swapSourceContentIds);
  swapSourceContentIdsRef.current = swapSourceContentIds;
  useEffect(() => {
    if (sharedSwapContentIds.length === 0 && swapSourceContentIdsRef.current.length > 0) {
      setSwapSourceContentIds([]);
    }
  }, [sharedSwapContentIds]);

  const handleSwapActivateRef = useRef(handleSwapActivate);
  const orderedSelectedContentIdsForShortcutRef = useRef(orderedSelectedContentIds);
  handleSwapActivateRef.current = handleSwapActivate;
  orderedSelectedContentIdsForShortcutRef.current = orderedSelectedContentIds;
  useEffect(() => {
    const handleActivateSwapShortcut = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string }>).detail;
      if (detail?.source !== scope) {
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

  return {
    handleSwapActivate,
    handleSwapExecute,
    handleDragDropReorder,
    swapSourceContentIds,
    setSwapSourceContentIds,
  };
}
