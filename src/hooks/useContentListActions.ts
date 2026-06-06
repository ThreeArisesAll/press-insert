import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../i18n";
import { Content } from "../types";
import {
  useAppStore,
  useContentDataStore,
  useContentSortMode,
  useContentUiStore,
  useModalStore,
  useSelectionStore,
} from "../store";
import { clearContentSelectionInStores, pruneSelectedContentIdsInStores } from "../store/selectedContentSync";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";
import { useExternalDialogRegistration } from "./useExternalDialogRegistration";
import { updateContentsPositions } from "../api/tauri";
import { computeSingleItemSwap } from "../utils/contentReorder";
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../utils/insertExecution";
import { playSound } from "../utils/sound";
import { resolveDeleteTargetContentIds } from "../utils/moveSelection";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import {
  getStarToggleActionLabel,
  orderStarToggleTargetContentIds,
  repositionContentsAfterStarToggles,
  resolveStarToggleTargetContentIds,
} from "../utils/starToggle";
import { PAGE_JUMP_SIZE } from "../components/ContentList/constants";

// ============================================================
// Types
// ============================================================

export interface ContentListActionsConfig {
  /** Unique scope identifier for this list instance (e.g., "content-list" or "search-results") */
  scope: "content-list" | "search-results";

  /** Current contents visible in this list */
  contents: Content[];

  /** Map from content ID to Content for O(1) lookup */
  contentById: Map<number, Content>;

  /** Ordered list of currently selected content IDs */
  orderedSelectedContentIds: number[];

  /** Ref to ordered selected content IDs (for stable access in callbacks) */
  orderedSelectedContentIdsRef: React.RefObject<number[]>;

  /** Ref to contentById (for stable access in callbacks) */
  contentByIdRef: React.RefObject<Map<number, Content>>;

  /** Ref to the ordered visible content IDs for star toggle ordering */
  orderedVisibleContentIdsRef: React.RefObject<number[]>;

  /** Current input mode */
  inputMode: string;

  /** Ref to inputMode (for stable access in callbacks) */
  inputModeRef: React.RefObject<string>;

  /** Library ID for single-library views; null for cross-library views */
  libraryId: number | null;

  /** Optional: order target contents for star toggle (e.g., by search sort mode) */
  orderStarToggleUpdates?: (contents: Content[]) => Content[];

  /** Resolve the library ID for swap source content IDs */
  resolveSwapSourceLibraryId: (newIds: number[], contentById: Map<number, Content>) => number | null;

  /** Persist position changes for a library */
  persistPositions: (libraryId: number, positions: Array<{ id: number; position: number }>) => Promise<void>;

  /** Persist position changes across multiple libraries */
  persistPositionsByLibrary: (changes: Map<number, Array<{ id: number; position: number }>>) => Promise<void>;

  /** Navigate selection in a direction. Called by keyboard handler. */
  navigateSelection?: (direction: NavigationDirection, shiftKey: boolean) => void;

  /** Select a content item from search results */
  onSelectResult?: (content: Content, modifiers: { ctrlKey: boolean; shiftKey: boolean }) => void;

  /** Map from content ID to its index in the visible list (for search results) */
  contentIdToIndex?: Map<number, number>;

  /** Currently selected content ID (for search results keyboard nav) */
  selectedContentId?: number | null;

  /** Whether to blur active element on background click */
  blurOnBackgroundClick?: boolean;

  /** Whether to filter interactive elements on middle click */
  filterInteractiveMiddleClick?: boolean;
}

export type NavigationDirection = "prev" | "next" | "first" | "last" | "prevPage" | "nextPage";

export interface ContentListActionsReturn {
  /** Star toggle handler */
  handleToggleStar: (contentId: number, e: React.MouseEvent, contentIds?: number[]) => Promise<void>;

  /** Resolve star action label for given content IDs */
  resolveStarActionLabel: (contentIds: number[]) => string;

  /** Swap source content IDs */
  swapSourceContentIds: number[];

  /** Set swap source content IDs */
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<number[]>>;

  /** IDs currently being star-updated (for optimistic UI) */
  updatingStarIds: Set<number>;

  /** Activate swap mode for a content item */
  handleSwapActivate: (contentId: number) => void;

  /** Execute swap to target position */
  handleSwapExecute: (targetContentId: number) => Promise<void>;

  /** Handle background mouse down to clear selection */
  handleListBackgroundMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;

  /** Handle middle click insert */
  handleMiddleClickInsert: (contentId: number, e: React.MouseEvent) => Promise<void>;

  /** Handle keyboard navigation */
  handleGlobalKeyDown: (event: KeyboardEvent) => void;

  /** Prune selected content IDs that no longer exist */
  pruneSelectedContentIds: () => void;
}

// ============================================================
// Hook Implementation
// ============================================================

export function useContentListActions(config: ContentListActionsConfig): ContentListActionsReturn {
  const {
    scope,
    contents,
    contentById,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    contentByIdRef,
    orderedVisibleContentIdsRef,
    inputMode,
    inputModeRef,
    libraryId,
    orderStarToggleUpdates,
    resolveSwapSourceLibraryId,
    persistPositions,
    persistPositionsByLibrary,
    navigateSelection,
    onSelectResult,
    contentIdToIndex,
    selectedContentId,
    blurOnBackgroundClick = false,
    filterInteractiveMiddleClick = false,
  } = config;

  const { t } = useI18n();
  const contentSortMode = useContentSortMode();
  const { isAnyModalOpen, openDeleteContentModal } = useModalStore();
  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);

  const [swapSourceContentIds, setSwapSourceContentIds] = useState<number[]>([]);
  const [updatingStarIds, setUpdatingStarIds] = useState<Set<number>>(new Set());

  // ============================================================
  // Prune selected content IDs
  // ============================================================

  const pruneSelectedContentIds = useCallback(() => {
    pruneSelectedContentIdsInStores(
      contents.map((c) => c.id),
      scope,
    );
  }, [scope, contents]);

  // ============================================================
  // Star toggle
  // ============================================================

  const resolveStarActionLabel = useCallback(
    (contentIds: number[]) => {
      const targetContents = contentIds
        .map((id) => contentById.get(id))
        .filter((content): content is Content => Boolean(content));

      return getStarToggleActionLabel(targetContents, t);
    },
    [contentById, t],
  );

  const handleToggleStar = useCallback(
    async (contentId: number, e: React.MouseEvent, contentIds?: number[]) => {
      e.stopPropagation();

      const targetContentIds = orderStarToggleTargetContentIds(
        contentIds?.length ?
          [...contentIds]
        : resolveStarToggleTargetContentIds(contentId, orderedSelectedContentIdsRef.current),
        orderedVisibleContentIdsRef.current,
      );

      let shouldProceed = false;
      setUpdatingStarIds((previous) => {
        if (targetContentIds.some((id) => previous.has(id))) {
          return previous;
        }
        const next = new Set(previous);
        targetContentIds.forEach((id) => next.add(id));
        shouldProceed = true;
        return next;
      });

      if (!shouldProceed) {
        return;
      }

      const appState = useAppStore.getState();
      const currentContents = appState.contents;
      const currentContentById = new Map(currentContents.map((content) => [content.id, content]));
      const targetContents = targetContentIds
        .map((id) => currentContentById.get(id))
        .filter((content): content is Content => Boolean(content));

      // Apply search-specific ordering if provided
      const targetContentsForUpdate = orderStarToggleUpdates ? orderStarToggleUpdates(targetContents) : targetContents;

      if (targetContents.length === 0) {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
        return;
      }

      const refreshAffectedLibraries = async (libraryIds: number[]) => {
        if (libraryIds.length === 0) {
          return false;
        }

        try {
          let refreshedAppContents = useAppStore.getState().contents;
          for (const affectedLibraryId of libraryIds) {
            const { getContents } = await import("../api/tauri");
            const refreshedContents = await getContents(affectedLibraryId);
            refreshedAppContents = mergeRefreshedLibrariesContents(refreshedAppContents, refreshedContents);
          }
          useAppStore.getState().setContents(refreshedAppContents);
          return true;
        } catch (refreshError) {
          console.error(`Failed to recover libraries after ${scope} star reorder failure:`, refreshError);
          return false;
        }
      };

      try {
        const updatedContents: Content[] = [];

        for (const targetContent of targetContentsForUpdate) {
          const updated = await invoke<Content>("update_content_starred", {
            input: { id: targetContent.id, is_starred: !targetContent.is_starred },
          });
          updatedContents.push(updated);
        }

        const nextContents = repositionContentsAfterStarToggles(
          currentContents,
          updatedContents,
          targetContents.map((content) => content.id),
        );
        const affectedLibraryIds = [...new Set(updatedContents.map((content) => content.library_id))];
        const changedPositionsByLibrary = new Map<number, Array<{ id: number; position: number }>>();

        for (const affectedLibraryId of affectedLibraryIds) {
          const currentLibraryContents = currentContents.filter((item) => item.library_id === affectedLibraryId);
          const currentPositionById = new Map(currentLibraryContents.map((item) => [item.id, item.position]));
          const nextLibraryContents = nextContents.filter((item) => item.library_id === affectedLibraryId);
          const changedPositions = nextLibraryContents
            .filter((item) => currentPositionById.get(item.id) !== item.position)
            .map((item) => ({ id: item.id, position: item.position }));

          if (changedPositions.length > 0) {
            changedPositionsByLibrary.set(affectedLibraryId, changedPositions);
          }
        }

        appState.setContents(nextContents);
        playSound("/sounds/success-3.mp3");

        if (changedPositionsByLibrary.size > 0) {
          try {
            await persistPositionsByLibrary(changedPositionsByLibrary);
          } catch (positionError) {
            console.error(`Failed to persist ${scope} star reorder:`, positionError);
            const recovered = await refreshAffectedLibraries(affectedLibraryIds);
            if (!recovered) {
              appState.setContents(currentContents);
            }
          }
        }
      } catch (error) {
        const successfulLibraryIds = [...new Set(targetContents.map((content) => content.library_id))];
        const recovered = await refreshAffectedLibraries(successfulLibraryIds);
        if (!recovered) {
          appState.setContents(currentContents);
        }
        console.error(`Failed to toggle star from ${scope}:`, error);
      } finally {
        setUpdatingStarIds((previous) => {
          const next = new Set(previous);
          targetContentIds.forEach((id) => next.delete(id));
          return next;
        });
      }
    },
    [
      scope,
      orderedSelectedContentIdsRef,
      orderedVisibleContentIdsRef,
      orderStarToggleUpdates,
      persistPositionsByLibrary,
    ],
  );

  // ============================================================
  // Swap activation
  // ============================================================

  const handleSwapActivate = useCallback(
    (contentId: number) => {
      const currentSwapIds = swapSourceContentIds;
      let newIds: number[];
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
    async (targetContentId: number) => {
      const sourceIds = swapSourceContentIds;
      if (sourceIds.length === 0) return;

      const targetContent = contentById.get(targetContentId);
      if (!targetContent) return;
      // Can't swap/move onto a target that's in the source group
      if (sourceIds.includes(targetContentId)) return;

      const appState = useAppStore.getState();
      const allContents = appState.contents;

      if (sourceIds.length === 1) {
        // Single item swap: exchange positions
        const swapResult = computeSingleItemSwap(sourceIds[0], targetContentId, allContents);
        if (!swapResult) return;

        const currentContents = allContents;
        appState.setContents(swapResult.updated);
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
          appState.setContents(currentContents);
        }
        return;
      }

      // Multi-item group move: place all source items after the target
      const sourceContents = sourceIds
        .map((id) => allContents.find((c) => c.id === id))
        .filter((c): c is typeof c => c != null)
        .sort((a, b) => a.position - b.position);

      if (sourceContents.length === 0) return;

      const nonSourceIds = new Set(sourceIds);

      if (libraryId !== null) {
        // Single-library mode (ContentList)
        const scopedContents = allContents.filter((c) => c.library_id === libraryId);
        const nonSourceItems = scopedContents
          .filter((c) => !nonSourceIds.has(c.id))
          .sort((a, b) => a.position - b.position);

        const rebuild: { id: number; position: number }[] = [];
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
        appState.setContents([...otherContents, ...updatedScopedContents]);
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
          appState.setContents(allContents);
        }
      } else {
        // Cross-library mode (SearchResultsList)
        const sourceByLibrary = new Map<number, typeof sourceContents>();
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

          const rebuild: { id: number; position: number }[] = [];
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
        appState.setContents(updatedContents);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();

        try {
          const libraries = new Map<number, { id: number; position: number }[]>();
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
          appState.setContents(originalContents);
        }
      }
    },
    [swapSourceContentIds, contentById, libraryId, scope, persistPositions, persistPositionsByLibrary],
  );

  // ============================================================
  // Background mouse down
  // ============================================================

  const handleListBackgroundMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!e.currentTarget.contains(target)) return;
      if (target.closest("[data-content-id]")) return;
      if (target.closest('[data-content-context-menu="true"]')) return;

      clearContentSelectionInStores();
      if (blurOnBackgroundClick && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    },
    [blurOnBackgroundClick],
  );

  // ============================================================
  // Middle click insert
  // ============================================================

  const handleMiddleClickInsert = useCallback(
    async (contentId: number, e: React.MouseEvent) => {
      const currentInputMode = inputModeRef?.current ?? inputMode;
      if (e.defaultPrevented || e.button !== 1 || currentInputMode !== "normal") {
        return;
      }

      if (filterInteractiveMiddleClick) {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
          return;
        }
      }

      e.preventDefault();
      e.stopPropagation();

      try {
        const content = contentByIdRef?.current?.get(contentId) ?? contentById.get(contentId);
        const currentOrderedSelectedIds = orderedSelectedContentIdsRef?.current ?? orderedSelectedContentIds;
        const lookupFn = (selectedId: number) =>
          contentByIdRef?.current?.get(selectedId) ?? contentById.get(selectedId) ?? null;

        const { shouldInsertOrderedSelection, orderedContents } = resolveOrderedSelectionMiddleClickInsert(
          contentId,
          currentOrderedSelectedIds,
          lookupFn,
        );

        if (shouldInsertOrderedSelection) {
          const result = await executeOrderedContentInsert(orderedContents);
          if (result?.success) {
            playSound("/sounds/success-2.mp3");
          }
          return;
        }

        const result = await executeContentInsert(contentId, { content });
        if (result?.success) {
          playSound("/sounds/success-2.mp3");
        }
      } catch (error) {
        console.error(`[${scope}] Middle click insert failed:`, error);
      }
    },
    [
      scope,
      contentById,
      contentByIdRef,
      inputMode,
      inputModeRef,
      orderedSelectedContentIds,
      orderedSelectedContentIdsRef,
      filterInteractiveMiddleClick,
    ],
  );

  // ============================================================
  // Keyboard navigation
  // ============================================================

  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (contents.length === 0) return;

      if (event.key === "Escape" && swapSourceContentIds.length > 0) {
        event.preventDefault();
        stopGlobalKeydownDispatch(event);
        setSwapSourceContentIds([]);
        useContentUiStore.getState().clearSharedSwapContentIds();
        return;
      }

      if (isAnyModalOpen()) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isEditableTarget) {
        return;
      }

      // ContentList mode: delegate to navigateSelection
      if (navigateSelection) {
        const currentSelectedContentId = useContentDataStore.getState().selectedContentId;

        switch (event.key) {
          case "ArrowUp":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("prev", event.shiftKey);
            break;
          case "ArrowDown":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("next", event.shiftKey);
            break;
          case "Home":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("first", event.shiftKey);
            break;
          case "End":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("last", event.shiftKey);
            break;
          case "PageUp":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("prevPage", event.shiftKey);
            break;
          case "PageDown":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            navigateSelection("nextPage", event.shiftKey);
            break;
          case "Delete":
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            if (currentSelectedContentId !== null) {
              const { selectedContentIds: latestSelectedContentIds, selectionScope: latestSelectionScope } =
                useSelectionStore.getState();
              openDeleteContentModal(
                currentSelectedContentId,
                resolveDeleteTargetContentIds(
                  currentSelectedContentId,
                  latestSelectionScope === scope ? latestSelectedContentIds : [],
                ),
              );
            }
            break;
        }
        return;
      }

      // SearchResultsList mode: inline navigation with onSelectResult
      if (onSelectResult && contentIdToIndex && selectedContentId !== undefined) {
        const currentIndex = selectedContentId !== null ? (contentIdToIndex.get(selectedContentId) ?? -1) : -1;
        const results = contents;

        switch (event.key) {
          case "ArrowUp": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            const nextIndex =
              currentIndex === -1 ? results.length - 1 : (currentIndex - 1 + results.length) % results.length;
            onSelectResult(results[nextIndex], { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
            break;
          }
          case "ArrowDown": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % results.length;
            onSelectResult(results[nextIndex], { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
            break;
          }
          case "Home": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            onSelectResult(results[0], { ctrlKey: false, shiftKey: event.shiftKey });
            break;
          }
          case "End": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            onSelectResult(results[results.length - 1], { ctrlKey: false, shiftKey: event.shiftKey });
            break;
          }
          case "PageUp": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            const nextIndex = currentIndex === -1 ? 0 : Math.max(0, currentIndex - PAGE_JUMP_SIZE);
            onSelectResult(results[nextIndex], { ctrlKey: false, shiftKey: event.shiftKey });
            break;
          }
          case "PageDown": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            const nextIndex =
              currentIndex === -1 ?
                Math.min(results.length - 1, PAGE_JUMP_SIZE - 1)
              : Math.min(results.length - 1, currentIndex + PAGE_JUMP_SIZE);
            onSelectResult(results[nextIndex], { ctrlKey: false, shiftKey: event.shiftKey });
            break;
          }
          case "Delete": {
            event.preventDefault();
            stopGlobalKeydownDispatch(event);
            if (selectedContentId !== null) {
              const { selectedContentIds: latestSelectedContentIds, selectionScope: latestSelectionScope } =
                useSelectionStore.getState();
              openDeleteContentModal(
                selectedContentId,
                resolveDeleteTargetContentIds(
                  selectedContentId,
                  latestSelectionScope === scope ? latestSelectedContentIds : [],
                ),
              );
            }
            break;
          }
        }
      }
    },
    [
      contents,
      scope,
      swapSourceContentIds,
      isAnyModalOpen,
      navigateSelection,
      onSelectResult,
      contentIdToIndex,
      selectedContentId,
      openDeleteContentModal,
    ],
  );

  useGlobalKeydown(handleGlobalKeyDown, { priority: 20 });

  // ============================================================
  // Swap state sync effects
  // ============================================================

  useExternalDialogRegistration(swapSourceContentIds.length > 0);

  // Clear swap state when sort mode changes
  useEffect(() => {
    if (swapSourceContentIds.length > 0) {
      setSwapSourceContentIds([]);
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
    handleToggleStar,
    resolveStarActionLabel,
    swapSourceContentIds,
    setSwapSourceContentIds,
    updatingStarIds,
    handleSwapActivate,
    handleSwapExecute,
    handleListBackgroundMouseDown,
    handleMiddleClickInsert,
    handleGlobalKeyDown,
    pruneSelectedContentIds,
  };
}
