/**
 * ## useMiddleClickInsert
 *
 * Handles middle-click (mouse button 1) insertion of content into the
 * foreground application.
 *
 * When middle-clicking on a content item:
 * 1. If the item is part of the current selection, inserts *all* selected
 *    items in order via {@link executeOrderedContentInsert}.
 * 2. Otherwise, inserts just the clicked item via
 *    {@link executeContentInsert}.
 * 3. Plays a sound on successful insert.
 *
 * Skips insertion when not in "normal" input mode, when the default action
 * is already prevented, or (optionally) when clicking on interactive child
 * elements.
 *
 * @param input - {@link UseMiddleClickInsertInput}
 * @returns {@link UseMiddleClickInsertReturn}
 */
import { useCallback } from "react";
import { Content } from "../../types";
import {
  executeContentInsert,
  executeOrderedContentInsert,
  resolveOrderedSelectionMiddleClickInsert,
} from "../../utils/insertExecution";
import { playSound } from "../../utils/sound";

export interface UseMiddleClickInsertInput {
  scope: "content-list" | "search-results";
  contentById: Map<number, Content>;
  contentByIdRef: React.RefObject<Map<number, Content>>;
  inputMode: string;
  inputModeRef: React.RefObject<string>;
  orderedSelectedContentIds: number[];
  orderedSelectedContentIdsRef: React.RefObject<number[]>;
  filterInteractiveMiddleClick: boolean;
}

export interface UseMiddleClickInsertReturn {
  handleMiddleClickInsert: (contentId: number, e: React.MouseEvent) => Promise<void>;
}

export function useMiddleClickInsert(input: UseMiddleClickInsertInput): UseMiddleClickInsertReturn {
  const {
    scope,
    contentById,
    contentByIdRef,
    inputMode,
    inputModeRef,
    orderedSelectedContentIds,
    orderedSelectedContentIdsRef,
    filterInteractiveMiddleClick,
  } = input;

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

  return { handleMiddleClickInsert };
}
