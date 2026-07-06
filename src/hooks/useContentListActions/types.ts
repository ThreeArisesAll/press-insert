/**
 * Shared type definitions for the useContentListActions hook family.
 *
 * @module useContentListActions/types
 */
import type { Content, ContentId, LibraryId } from "../../types";
import type { NavigationDirection } from "../../components/ContentList/keyboardNavigation";

export type { NavigationDirection };

export interface ContentListActionsConfig {
  /** Unique scope identifier for this list instance (e.g., "content-list" or "search-results") */
  scope: "content-list" | "search-results";

  /** Current contents visible in this list */
  contents: Content[];

  /** Map from content ID to Content for O(1) lookup */
  contentById: Map<ContentId, Content>;

  /** Ordered list of currently selected content IDs */
  orderedSelectedContentIds: ContentId[];

  /** Ref to ordered selected content IDs (for stable access in callbacks) */
  orderedSelectedContentIdsRef: React.RefObject<ContentId[]>;

  /** Ref to contentById (for stable access in callbacks) */
  contentByIdRef: React.RefObject<Map<ContentId, Content>>;

  /** Ref to the ordered visible content IDs for star toggle ordering */
  orderedVisibleContentIdsRef: React.RefObject<ContentId[]>;

  /** Current input mode */
  inputMode: string;

  /** Ref to inputMode (for stable access in callbacks) */
  inputModeRef: React.RefObject<string>;

  /** Library ID for single-library views; null for cross-library views */
  libraryId: LibraryId | null;

  /** Optional: order target contents for star toggle (e.g., by search sort mode) */
  orderStarToggleUpdates?: (contents: Content[]) => Content[];

  /** Resolve the library ID for swap source content IDs */
  resolveSwapSourceLibraryId: (newIds: ContentId[], contentById: Map<ContentId, Content>) => LibraryId | null;

  /** Persist position changes for a library */
  persistPositions: (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) => Promise<void>;

  /** Persist position changes across multiple libraries */
  persistPositionsByLibrary: (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => Promise<void>;

  /** Navigate selection in a direction. Called by keyboard handler. */
  navigateSelection?: (direction: NavigationDirection, shiftKey: boolean) => void;

  /** Select a content item from search results */
  onSelectResult?: (
    content: Content,
    modifiers: { ctrlKey: boolean; shiftKey: boolean; isNavigation?: boolean },
  ) => void;

  /** Map from content ID to its index in the visible list (for search results) */
  contentIdToIndex?: Map<ContentId, number>;

  /** Currently selected content ID (for search results keyboard nav) */
  selectedContentId?: ContentId | null;

  /** Whether to blur active element on background click */
  blurOnBackgroundClick?: boolean;

  /** Whether to filter interactive elements on middle click */
  filterInteractiveMiddleClick?: boolean;
}

export interface ContentListActionsReturn {
  /** Star toggle handler */
  handleToggleStar: (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => Promise<void>;

  /** Resolve star action label for given content IDs */
  resolveStarActionLabel: (contentIds: ContentId[]) => string;

  /** Swap source content IDs */
  swapSourceContentIds: ContentId[];

  /** Set swap source content IDs */
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<ContentId[]>>;

  /** IDs currently being star-updated (for optimistic UI) */
  updatingStarIds: Set<ContentId>;

  /** Activate swap mode for a content item */
  handleSwapActivate: (contentId: ContentId) => void;

  /** Execute swap to target position */
  handleSwapExecute: (targetContentId: ContentId) => Promise<void>;

  /** Handle background mouse down to clear selection */
  handleListBackgroundMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;

  /** Handle middle click insert */
  handleMiddleClickInsert: (contentId: ContentId, e: React.MouseEvent) => Promise<void>;

  /** Handle keyboard navigation */
  handleGlobalKeyDown: (event: KeyboardEvent) => void;

  /** Prune selected content IDs that no longer exist */
  pruneSelectedContentIds: () => void;
}
