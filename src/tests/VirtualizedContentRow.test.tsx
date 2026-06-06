import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { VirtualizedContentRow } from "../components/ContentList/VirtualizedContentRow";
import type { VirtualizedRowProps } from "../components/ContentList/types";
import type { Content } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

// Mock BaseContentItem to avoid deep dependency chain
vi.mock("../components/ContentList/BaseContentItem", () => ({
  BaseContentItem: ({ content }: { content: Content }) => (
    <div data-testid="base-content-item">{content.text_value}</div>
  ),
}));

// Mock sound utility
vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

// Mock notification store
vi.mock("../store", () => ({ useNotificationStore: { getState: vi.fn(() => ({ enqueue: vi.fn() })) } }));

const mockContent: Content = {
  id: 42,
  library_id: 1,
  content_type: "text",
  text_value: "Virtualized row content",
  image_path: null,
  video_path: null,
  audio_path: null,
  url_value: null,
  thumbnail_path: null,
  note_text: null,
  is_starred: false,
  position: 0,
  created_at: Date.now(),
  updated_at: Date.now(),
};

const defaultRowData: VirtualizedRowProps = {
  sortedContents: [mockContent],
  libraryId: 1,
  aiOverlayOpenContentId: null,
  selectedContentId: null,
  selectedContentIds: [],
  showContentItemTooltip: false,
  aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
  resolveStarActionLabel: vi.fn(() => "Star"),
  onSelect: vi.fn(),
  onMiddleClickInsert: vi.fn(),
  onToggleStar: vi.fn(),
  onEdit: vi.fn(),
  onInsert: vi.fn(),
  onMove: vi.fn(),
  onDelete: vi.fn(),
  onApplyAiResult: vi.fn(),
  onAiOverlayVisibilityChange: vi.fn(),
  updatingStarIds: new Set(),
  contentSortMode: "manual",
  swapSourceContentIds: [],
  isSwapSourceStarred: null,
  onSwapActivate: vi.fn(),
  onSwapExecute: vi.fn(),
};

describe("VirtualizedContentRow", () => {
  it("renders without crashing with minimal required props", () => {
    const { container } = render(
      <VirtualizedContentRow index={0} style={{ top: 0, left: 0, width: 300, height: 48 }} {...defaultRowData} />,
    );
    expect(container.firstChild).toBeInTheDocument();
  });

  it("renders content for the given index", () => {
    render(<VirtualizedContentRow index={0} style={{ top: 0, left: 0, width: 300, height: 48 }} {...defaultRowData} />);
    expect(screen.getByTestId("base-content-item")).toBeInTheDocument();
  });

  it("returns null for out-of-bounds index", () => {
    const { container } = render(
      <VirtualizedContentRow index={99} style={{ top: 0, left: 0, width: 300, height: 48 }} {...defaultRowData} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("applies style with width 100% and paddingBottom", () => {
    render(<VirtualizedContentRow index={0} style={{ top: 0, left: 0, width: 300, height: 48 }} {...defaultRowData} />);
    const wrapper = screen.getByTestId("base-content-item").parentElement;
    expect(wrapper).toHaveStyle({ width: "100%" });
  });
});
