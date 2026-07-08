import type { Content, ContentId, LibraryId } from "../../types";
import type { NavigationDirection } from "../../components/ContentList/keyboardNavigation";

export interface ContentListActionsConfig {
  scope: "content-list" | "search-results";
  contents: Content[];
  contentById: Map<ContentId, Content>;
  orderedSelectedContentIds: ContentId[];
  orderedSelectedContentIdsRef: React.RefObject<ContentId[]>;
  orderedVisibleContentIdsRef: React.RefObject<ContentId[]>;
  inputMode: string;
  orderStarToggleUpdates?: (contents: Content[]) => Content[];
  resolveSwapSourceLibraryId: (newIds: ContentId[], contentById: Map<ContentId, Content>) => LibraryId | null;
  persistPositions: (libraryId: LibraryId, positions: Array<{ id: ContentId; position: number }>) => Promise<void>;
  persistPositionsByLibrary: (changes: Map<LibraryId, Array<{ id: ContentId; position: number }>>) => Promise<void>;
  navigateSelection?: (direction: NavigationDirection, shiftKey: boolean) => void;
  onSelectResult?: (
    content: Content,
    modifiers: { ctrlKey: boolean; shiftKey: boolean; isNavigation?: boolean },
  ) => void;
  contentIdToIndex?: Map<ContentId, number>;
  selectedContentId?: ContentId | null;
  blurOnBackgroundClick?: boolean;
  filterInteractiveMiddleClick?: boolean;
}

export interface ContentListActionsReturn {
  handleToggleStar: (contentId: ContentId, e: React.MouseEvent, contentIds?: ContentId[]) => Promise<void>;
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  swapSourceContentIds: ContentId[];
  setSwapSourceContentIds: React.Dispatch<React.SetStateAction<ContentId[]>>;
  updatingStarIds: Set<ContentId>;
  handleSwapActivate: (contentId: ContentId) => void;
  handleSwapExecute: (targetContentId: ContentId) => Promise<void>;
  handleListBackgroundMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  handleMiddleClickInsert: (contentId: ContentId, e: React.MouseEvent) => Promise<void>;
  pruneSelectedContentIds: () => void;
}
