import { useEffect, useRef } from "react";
import type { Content, ContentId, InputMode } from "../../types";

interface UseContentListRefsParams {
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  sortedContentIds: ContentId[];
  inputMode: InputMode;
}

interface UseContentListRefsReturn {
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
  const inputModeRef = useRef(inputMode);
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);

  useEffect(() => {
    inputModeRef.current = inputMode;
  }, [inputMode]);

  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  return { inputModeRef, contentByIdRef, orderedSelectedContentIdsRef, sortedContentIdsRef };
}
