import { useMemo } from "react";
import type { Content } from "../types";
import { buildContentTokenIndex, type ContentTokenIndex } from "../utils/contentRapidId";

/**
 * Memoized hook that builds a token → Content lookup index.
 * Maps both Rapid ID (as string) and Rapid Alias (lowercased) to Content.
 * Shared by useQuickInsert and useComboInsert to avoid duplicate index construction.
 */
export function useContentRapidIdIndex(contents: Content[]): ContentTokenIndex {
  return useMemo(() => buildContentTokenIndex(contents), [contents]);
}
