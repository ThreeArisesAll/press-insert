import { useEffect, useRef } from "react";
import type { Content, ContentId } from "../../types";

interface UseContentListRefsParams {
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  sortedContentIds: ContentId[];
}

interface UseContentListRefsReturn {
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
}: UseContentListRefsParams): UseContentListRefsReturn {
  const contentByIdRef = useRef(contentById);
  const orderedSelectedContentIdsRef = useRef(orderedSelectedContentIds);
  const sortedContentIdsRef = useRef(sortedContentIds);

  useEffect(() => {
    contentByIdRef.current = contentById;
    orderedSelectedContentIdsRef.current = orderedSelectedContentIds;
    sortedContentIdsRef.current = sortedContentIds;
  }, [contentById, orderedSelectedContentIds, sortedContentIds]);

  return { contentByIdRef, orderedSelectedContentIdsRef, sortedContentIdsRef };
}
