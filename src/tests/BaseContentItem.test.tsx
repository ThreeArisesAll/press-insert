import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { BaseContentItem } from "../components/ContentList/BaseContentItem";
import type { BaseContentItemProps } from "../components/ContentList/types";
import type { Content, AiEngineConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

// Mock ContentItemBody since it has heavy Tauri/store dependencies
vi.mock("../components/ContentList/ContentItemBody", () => ({
  BaseContentItemBody: ({ content, isSelected }: { content: Content; isSelected: boolean }) => (
    <div data-testid="content-item-body" data-content-id={content.id} data-selected={isSelected}>
      {content.text_value}
    </div>
  ),
}));

const mockContent: Content = {
  id: 1,
  library_id: 10,
  content_type: "text",
  text_value: "Hello world",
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

const mockActions: BaseContentItemProps["actions"] = {
  onToggleStar: vi.fn(),
  onEdit: vi.fn(),
  onInsert: vi.fn(),
  onMove: vi.fn(),
  onDelete: vi.fn(),
  onApplyAiResult: vi.fn(),
  onSwapActivate: vi.fn(),
  onSwapExecute: vi.fn(),
};

const defaultProps: BaseContentItemProps = {
  content: mockContent,
  config: { isSelected: false },
  actions: mockActions,
  showContentItemTooltip: false,
  aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
  starActionTargetContentIds: [],
  resolveStarActionLabel: vi.fn(() => "Star"),
  contentSortMode: "manual",
  swapSourceContentIds: [],
  isSwapSourceStarred: null,
};

describe("BaseContentItem", () => {
  it("renders without crashing with minimal required props", () => {
    const { container } = render(<BaseContentItem {...defaultProps} />);
    expect(container.firstChild).toBeInTheDocument();
  });

  it("sets data-content-id attribute on the container", () => {
    render(<BaseContentItem {...defaultProps} />);
    const el = screen.getByTestId("content-item-body").parentElement;
    expect(el).toHaveAttribute("data-content-id", "1");
  });

  it("sets data-is-starred attribute based on content", () => {
    render(<BaseContentItem {...defaultProps} />);
    const el = screen.getByTestId("content-item-body").parentElement;
    expect(el).toHaveAttribute("data-is-starred", "false");
  });

  it("sets data-selected attribute based on config", () => {
    render(<BaseContentItem {...defaultProps} config={{ isSelected: true }} />);
    const el = screen.getByTestId("content-item-body").parentElement;
    expect(el).toHaveAttribute("data-selected", "true");
  });

  it("applies border-l-4 border-primary class for text content type", () => {
    render(<BaseContentItem {...defaultProps} />);
    const el = screen.getByTestId("content-item-body").parentElement;
    expect(el?.className).toContain("border-primary");
  });
});
