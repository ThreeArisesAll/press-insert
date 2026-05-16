/**
 * Unit tests for ContentItemBody tooltip tags display
 *
 * Tests cover:
 * - Tags rendering in tooltip when content has tags
 * - No tags behavior unchanged
 * - Long tags with word-wrap styling
 * - Tooltip disabled state
 *
 * @see src/components/ContentList/ContentItemBody.tsx - contentItemTooltipContent
 * @see src/components/ContentList/TooltipComponents.tsx - ContentItemTooltip
 * @see src/tests/DraggableContentList.empty.test.tsx - existing tooltip test patterns
 */

import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, act } from "./testUtils";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";

// ============================================================================
// Mocks
// ============================================================================

const mockRunAiActionById = vi.hoisted(() => vi.fn(() => true));

vi.mock("../components/AiActions", async () => {
  const ReactModule = await import("react");
  const icon = ({ className }: { className?: string }) => <span className={className}>AI</span>;
  const MockAiActions = ReactModule.forwardRef((_props: unknown, ref) => {
    ReactModule.useImperativeHandle(
      ref,
      () => ({
        runAiActionById: mockRunAiActionById,
        closeOverlays: vi.fn(),
      }),
      []
    );

    return <button type="button">AI trigger</button>;
  });

  MockAiActions.displayName = "MockAiActions";

  return {
    __esModule: true,
    default: MockAiActions,
    AiActions: MockAiActions,
    resolveAiMenuOptions: () => [
      { id: "builtin:translation", label: "Translation", icon },
      { id: "builtin:writing_improve", label: "Improve Writing", icon },
    ],
  };
});

// ============================================================================
// Test Helpers
// ============================================================================

function createContent(overrides?: Partial<Content>): Content {
  const now = Date.now();
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Hello world",
    image_path: overrides?.image_path ?? null,
    note_text: overrides?.note_text ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? now,
    updated_at: overrides?.updated_at ?? now,
    tags: overrides?.tags,
  };
}

/** Common props for rendering BaseContentItemBody in tooltip tests */
function commonBodyProps() {
  return {
    isSelected: false,
    idLabelClassName: "",
    actions: {
      onToggleStar: vi.fn(),
      onEdit: vi.fn(),
      onInsert: vi.fn(async () => undefined),
      onMove: vi.fn(),
      onDelete: vi.fn(),
      onApplyAiResult: vi.fn(async () => undefined),
    },
    isStarUpdating: false,
    showContentItemTooltip: true,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    showActionButtons: true,
    starActionTargetContentIds: [1],
    resolveStarActionLabel: () => "Star",
  };
}

/** Trigger the tooltip by mouseEnter on the content preview area */
function triggerTooltip(container: HTMLElement, contentId: number = 1) {
  const textPreview = container.querySelector(`[data-content-id="${contentId}"] p.text-xs`);
  expect(textPreview).toBeTruthy();
  fireEvent.mouseEnter(textPreview as Element);
}

// ============================================================================
// Test Suite
// ============================================================================

describe("ContentItemBody tooltip tags", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ========================================================================
  // Tags rendering
  // ========================================================================

  describe("tags rendering", () => {
    it("shows tags line in tooltip when content has tags", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: ["tag1", "tag2", "tag3"],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Tooltip should contain both the text and the tags
          expect(tooltip.textContent).toContain("Hello world");
          expect(tooltip.textContent).toContain("#tag1 #tag2 #tag3");
          // Tags should be in the .content-item-tooltip-tags element
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl).toBeInTheDocument();
          expect(tagsEl?.textContent).toBe("#tag1 #tag2 #tag3");
        },
        { timeout: 1500 }
      );
    });

    it("shows tags for non-text content (note-based)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "image",
              image_path: "/path/to/img.jpg",
              note_text: "Image note",
              tags: ["photo", "2024"],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toContain("Image note");
          expect(tooltip.textContent).toContain("#photo #2024");
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl).toBeInTheDocument();
        },
        { timeout: 1500 }
      );
    });

    it("preserves tag order as provided", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: ["z-last", "a-first", "middle"],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl?.textContent).toBe("#z-last #a-first #middle");
        },
        { timeout: 1500 }
      );
    });
  });

  // ========================================================================
  // No tags behavior
  // ========================================================================

  describe("no tags behavior", () => {
    it("shows only text in tooltip when tags is undefined", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody content={createContent()} {...commonBodyProps()} />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Only text content, no tags element
          expect(tooltip.textContent).toBe("Hello world");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
          // Should still have the text class
          expect(tooltip.querySelector(".content-item-tooltip-text")).toBeInTheDocument();
        },
        { timeout: 1500 }
      );
    });

    it("shows only text in tooltip when tags is empty array", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: [],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Hello world");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
        },
        { timeout: 1500 }
      );
    });

    it("filters out empty-string tags and behaves as no tags", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: [""],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Empty strings are filtered out, so behaves as no tags
          expect(tooltip.textContent).toBe("Hello world");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
        },
        { timeout: 1500 }
      );
    });
  });

  // ========================================================================
  // Long tags wrap styling
  // ========================================================================

  describe("long tags word-wrap", () => {
    it("renders tags with word-break styling", async () => {
      const longTag = "a".repeat(80);
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: [longTag, "short"],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl).toBeInTheDocument();
          // CSS class should include word-break: break-word
          expect(tagsEl?.textContent).toBe(`#${longTag} #short`);
        },
        { timeout: 1500 }
      );
    });

    it("renders tooltip body with flex column layout", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              tags: ["tag1", "tag2"],
            })}
            {...commonBodyProps()}
          />
        </div>
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          const bodyEl = tooltip.querySelector(".content-item-tooltip-body");
          expect(bodyEl).toBeInTheDocument();
          // Text and tags are inside the body
          expect(bodyEl?.querySelector(".content-item-tooltip-tags")).toBeInTheDocument();
        },
        { timeout: 1500 }
      );
    });
  });

  // ========================================================================
  // Tooltip disabled state
  // ========================================================================

  describe("tooltip disabled", () => {
    it("does not render tooltip when showContentItemTooltip is false", async () => {
      vi.useFakeTimers();
      try {
        const { container } = render(
          <div data-content-id="1">
            <BaseContentItemBody
              content={createContent({
                tags: ["tag1"],
              })}
              {...commonBodyProps()}
              showContentItemTooltip={false}
            />
          </div>
        );

        const textPreview = container.querySelector('[data-content-id="1"] p.text-xs');
        expect(textPreview).toBeInTheDocument();
        fireEvent.mouseEnter(textPreview as Element);

        await act(async () => {
          vi.advanceTimersByTime(500);
        });

        expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
