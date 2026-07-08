import { useMemo } from "react";
import type { Content } from "../types";
import { buildContentTokenIndex, type ContentTokenIndex } from "../utils/contentRapidId";

export function useContentRapidIdIndex(contents: Content[]): ContentTokenIndex {
  return useMemo(() => buildContentTokenIndex(contents), [contents]);
}
