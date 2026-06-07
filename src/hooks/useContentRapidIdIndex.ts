import { useMemo } from "react";
import type { Content } from "../types";
import { buildContentRapidIdIndex, type ContentRapidIdIndex } from "../utils/contentRapidId";

/**
 * Memoized hook that builds a Rapid ID → Content lookup index.
 * Shared by useQuickInsert and useComboInsert to avoid duplicate index construction.
 */
export function useContentRapidIdIndex(contents: Content[]): ContentRapidIdIndex {
  return useMemo(() => buildContentRapidIdIndex(contents), [contents]);
}
