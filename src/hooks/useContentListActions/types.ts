/**
 * Shared type definitions for the useContentListActions hook family.
 *
 * @module useContentListActions/types
 */
import type { Content } from "../../types";
import type { NavigationDirection } from "../../components/ContentList/keyboardNavigation";

export type { NavigationDirection };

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
