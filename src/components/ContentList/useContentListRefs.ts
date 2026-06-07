import { useEffect, useRef } from "react";
import {
  extendRangeContentInStores,
  selectRangeContentInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "../../store/selectedContentSync";
import type { Content, ContentId, InputMode, LibraryId } from "../../types";

interface UseContentListRefsParams {
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  sortedContentIds: ContentId[];
  inputMode: InputMode;
}

interface UseContentListRefsReturn {
  toggleCtrlSelectedContentInStoresRef: React.MutableRefObject<typeof toggleCtrlSelectedContentInStores>;
  toggleSingleContentInStoresRef: React.MutableRefObject<typeof toggleSingleContentInStores>;
  selectRangeContentInStoresRef: React.MutableRefObject<typeof selectRangeContentInStores>;
  extendRangeContentInStoresRef: React.MutableRefObject<typeof extendRangeContentInStores>;
  inputModeRef: React.MutableRefObject<InputMode>;
  contentByIdRef: React.MutableRefObject<Map<ContentId, Content>>;
  orderedSelectedContentIdsRef: React.MutableRefObject<ContentId[]>;
  sortedContentIdsRef: React.MutableRefObject<ContentId[]>;
}

/**
 * Content list latest-value refs hook
 *
 * Maintains refs that always point to the latest values of props and derived
 * data, avoiding stale closures in event handlers and callbacks.
 */
export function useContentListRefs({
  contentById,
  orderedSelectedContentIds,
  sortedContentIds,
  inputMode,
}: UseContentListRefsParams): UseContentListRefsReturn {
  const toggleCtrlSelectedContentInStoresRef = useRef(toggleCtrlSelectedContentInStores);
  const toggleSingleContentInStoresRef = useRef(toggleSingleContentInStores);
  const selectRangeContentInStoresRef = useRef(selectRangeContentInStores);
  const extendRangeContentInStoresRef = useRef(extendRangeContentInStores);
  const inputModeRef = useRef(inputMode);
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);

  // Sync stable function refs and inputMode on every render
  useEffect(() => {
    toggleCtrlSelectedContentInStoresRef.current = toggleCtrlSelectedContentInStores;
    toggleSingleContentInStoresRef.current = toggleSingleContentInStores;
    selectRangeContentInStoresRef.current = selectRangeContentInStores;
    extendRangeContentInStoresRef.current = extendRangeContentInStores;
    inputModeRef.current = inputMode;
  }, [inputMode]);

  // Sync data refs when values change
  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  return {
    toggleCtrlSelectedContentInStoresRef,
    toggleSingleContentInStoresRef,
    selectRangeContentInStoresRef,
    extendRangeContentInStoresRef,
    inputModeRef,
    contentByIdRef,
    orderedSelectedContentIdsRef,
    sortedContentIdsRef,
  };
}
