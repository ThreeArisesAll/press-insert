import { useEffect, useRef } from "react";
import {
  extendRangeContent,
  selectRangeContent,
  toggleCtrlSelectedContent,
  toggleSingleContent,
} from "../../store/stateActions";
import type { Content, ContentId, InputMode, LibraryId } from "../../types";

interface UseContentListRefsParams {
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  sortedContentIds: ContentId[];
  inputMode: InputMode;
}

interface UseContentListRefsReturn {
  toggleCtrlSelectedContentRef: React.MutableRefObject<typeof toggleCtrlSelectedContent>;
  toggleSingleContentRef: React.MutableRefObject<typeof toggleSingleContent>;
  selectRangeContentRef: React.MutableRefObject<typeof selectRangeContent>;
  extendRangeContentRef: React.MutableRefObject<typeof extendRangeContent>;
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
  const toggleCtrlSelectedContentRef = useRef(toggleCtrlSelectedContent);
  const toggleSingleContentRef = useRef(toggleSingleContent);
  const selectRangeContentRef = useRef(selectRangeContent);
  const extendRangeContentRef = useRef(extendRangeContent);
  const inputModeRef = useRef(inputMode);
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);

  // Sync stable function refs and inputMode on every render
  useEffect(() => {
    toggleCtrlSelectedContentRef.current = toggleCtrlSelectedContent;
    toggleSingleContentRef.current = toggleSingleContent;
    selectRangeContentRef.current = selectRangeContent;
    extendRangeContentRef.current = extendRangeContent;
    inputModeRef.current = inputMode;
  }, [inputMode]);

  // Sync data refs when values change
  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  return {
    toggleCtrlSelectedContentRef,
    toggleSingleContentRef,
    selectRangeContentRef,
    extendRangeContentRef,
    inputModeRef,
    contentByIdRef,
    orderedSelectedContentIdsRef,
    sortedContentIdsRef,
  };
}
