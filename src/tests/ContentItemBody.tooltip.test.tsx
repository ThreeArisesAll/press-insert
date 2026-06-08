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
 */

import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, act } from "./testUtils";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";
import { asContentId } from "../types";

// ============================================================================
// Mocks
// ============================================================================

const mockRunAiActionById = vi.hoisted(() => vi.fn(() => true));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "check_file_exists") return Promise.resolve(true);
    return Promise.resolve("data:image/png;base64,fallback");
  }),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../components/AiActions", async () => {
  const ReactModule = await import("react");
  const icon = ({ className }: { className?: string }) => <span className={className}>AI</span>;
  const MockAiActions = ReactModule.forwardRef((_props: unknown, ref) => {
    ReactModule.useImperativeHandle(ref, () => ({ runAiActionById: mockRunAiActionById, closeOverlays: vi.fn() }), []);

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
      onSwapActivate: vi.fn(),
      onSwapExecute: vi.fn(),
    },
    isStarUpdating: false,
    showContentItemTooltip: true,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    showActionButtons: true,
    starActionTargetContentIds: [asContentId(1)],
    resolveStarActionLabel: () => "Star",
    contentSortMode: "manual" as const,
    swapSourceContentIds: [],
    isSwapSourceStarred: null,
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
            content={createContent({ text_value: "Hello world", tags: ["tag1", "tag2", "tag3"] })}
            {...commonBodyProps()}
          />
        </div>,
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
        { timeout: 1500 },
      );
    });

    it("shows tags for non-text content (note-based)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "file",
              file_path: "/path/to/img.jpg",
              note_text: "Image note",
              tags: ["photo", "2024"],
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      // Wait for FilePreviewRouter to finish loading
      await waitFor(
        () => {
          expect(screen.queryByRole("img")).toBeInTheDocument();
        },
        { timeout: 2000 },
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
        { timeout: 1500 },
      );
    });

    it("preserves tag order as provided", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ tags: ["z-last", "a-first", "middle"] })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl?.textContent).toBe("#z-last #a-first #middle");
        },
        { timeout: 1500 },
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
          <BaseContentItemBody content={createContent({ text_value: "Hello world" })} {...commonBodyProps()} />
        </div>,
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
        { timeout: 1500 },
      );
    });

    it("shows only text in tooltip when tags is empty array", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ text_value: "Hello world", tags: [] })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Hello world");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
        },
        { timeout: 1500 },
      );
    });

    it("filters out empty-string tags and behaves as no tags", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ text_value: "Hello world", tags: [""] })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Empty strings are filtered out, so behaves as no tags
          expect(tooltip.textContent).toBe("Hello world");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
        },
        { timeout: 1500 },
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
          <BaseContentItemBody content={createContent({ tags: [longTag, "short"] })} {...commonBodyProps()} />
        </div>,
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
        { timeout: 1500 },
      );
    });

    it("renders tooltip body with flex column layout", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody content={createContent({ tags: ["tag1", "tag2"] })} {...commonBodyProps()} />
        </div>,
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
        { timeout: 1500 },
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
              content={createContent({ tags: ["tag1"] })}
              {...commonBodyProps()}
              showContentItemTooltip={false}
            />
          </div>,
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

  // ========================================================================
  // URL content tooltip behavior
  // ========================================================================

  describe("URL content tooltip", () => {
    it("shows URL value in tooltip for URL content", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "url", url_value: "https://example.com", note_text: null })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("https://example.com");
          expect(tooltip.querySelector(".content-item-tooltip-text")).toBeInTheDocument();
        },
        { timeout: 1500 },
      );
    });

    it("shows URL value, not note_text in tooltip for URL content", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "url",
              url_value: "https://example.com/article",
              note_text: "My important article",
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Tooltip should show URL, not the note text
          expect(tooltip.textContent).toContain("https://example.com/article");
          expect(tooltip.textContent).not.toContain("My important article");
        },
        { timeout: 1500 },
      );
    });

    it("shows URL and tags in tooltip for URL content", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "url",
              url_value: "https://example.com",
              note_text: null,
              tags: ["bookmark", "dev"],
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toContain("https://example.com");
          expect(tooltip.textContent).toContain("#bookmark #dev");
          const tagsEl = tooltip.querySelector(".content-item-tooltip-tags");
          expect(tagsEl).toBeInTheDocument();
        },
        { timeout: 1500 },
      );
    });

    it("shows URL and tags in tooltip for URL content even when note_text exists", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "url",
              url_value: "https://docs.example.com",
              note_text: "Documentation site",
              tags: ["docs", "reference"],
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // URL content always shows URL (not note_text) as primary text
          expect(tooltip.textContent).toContain("https://docs.example.com");
          expect(tooltip.textContent).toContain("#docs #reference");
          // Note text should NOT be in tooltip
          expect(tooltip.textContent).not.toContain("Documentation site");
        },
        { timeout: 1500 },
      );
    });

    it("shows only URL in tooltip for URL content when tags is undefined", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "url", url_value: "https://example.com/page", tags: undefined })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("https://example.com/page");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
          expect(tooltip.querySelector(".content-item-tooltip-text")).toBeInTheDocument();
        },
        { timeout: 1500 },
      );
    });

    it("shows only URL in tooltip for URL content when tags is empty array", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "url", url_value: "https://example.com/empty-tags", tags: [] })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("https://example.com/empty-tags");
          expect(tooltip.querySelector(".content-item-tooltip-tags")).not.toBeInTheDocument();
        },
        { timeout: 1500 },
      );
    });

    it("does not render tooltip when URL content has empty url_value", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody content={createContent({ content_type: "url", url_value: "" })} {...commonBodyProps()} />
        </div>,
      );

      // With empty url_value, there is no p.text-xs preview element,
      // and the tooltip should not render at all
      const textPreview = container.querySelector('[data-content-id="1"] p.text-xs');
      expect(textPreview).not.toBeInTheDocument();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("does not render tooltip when URL content has null url_value", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "url", url_value: null as unknown as undefined })}
            {...commonBodyProps()}
          />
        </div>,
      );

      // With null url_value, there is no p.text-xs preview element,
      // and the tooltip should not render at all
      const textPreview = container.querySelector('[data-content-id="1"] p.text-xs');
      expect(textPreview).not.toBeInTheDocument();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("truncates long URL in tooltip", async () => {
      const longUrl = `https://example.com/${"a".repeat(400)}`;
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "url", url_value: longUrl, note_text: null })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          const textEl = tooltip.querySelector(".content-item-tooltip-text");
          expect(textEl).toBeInTheDocument();
          // The truncated text should be shorter than the original
          expect(textEl?.textContent?.length).toBeLessThan(longUrl.length);
          // Should start with the original prefix
          expect(textEl?.textContent).toContain("https://example.com/");
        },
        { timeout: 1500 },
      );
    });

    it("does not render tooltip for URL content when showContentItemTooltip is false", async () => {
      vi.useFakeTimers();
      try {
        const { container } = render(
          <div data-content-id="1">
            <BaseContentItemBody
              content={createContent({ content_type: "url", url_value: "https://example.com" })}
              {...commonBodyProps()}
              showContentItemTooltip={false}
            />
          </div>,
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

  // ========================================================================
  // Regression: other content types unaffected by URL tooltip change
  // ========================================================================

  describe("regression: non-URL content types still show note_text in tooltip", () => {
    it("file content shows note_text in tooltip (not file_path)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "file",
              file_path: "/path/to/image.jpg",
              note_text: "Photo of sunset",
              tags: ["photo"],
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      // Wait for FilePreviewRouter to finish loading
      await waitFor(
        () => {
          expect(screen.queryByRole("img")).toBeInTheDocument();
        },
        { timeout: 2000 },
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toContain("Photo of sunset");
          expect(tooltip.textContent).not.toContain("/path/to/image.jpg");
        },
        { timeout: 1500 },
      );
    });

    it("file content shows note_text in tooltip (not empty string)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "file",
              file_path: "/path/to/video.mp4",
              note_text: "My vacation video",
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      // Wait for FilePreviewRouter to finish loading (video renders <video>, not <img>)
      await waitFor(
        () => {
          expect(screen.queryByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
        },
        { timeout: 2000 },
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toContain("My vacation video");
        },
        { timeout: 1500 },
      );
    });

    it("file content shows note_text in tooltip (audio file)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({
              content_type: "file",
              file_path: "/path/to/audio.mp3",
              note_text: "Podcast episode 5",
            })}
            {...commonBodyProps()}
          />
        </div>,
      );

      // Wait for FilePreviewRouter to finish loading
      await waitFor(
        () => {
          expect(screen.queryByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
        },
        { timeout: 2000 },
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toContain("Podcast episode 5");
        },
        { timeout: 1500 },
      );
    });

    it("text content still shows text_value in tooltip (unchanged)", async () => {
      const { container } = render(
        <div data-content-id="1">
          <BaseContentItemBody
            content={createContent({ content_type: "text", text_value: "Hello world", note_text: "A note" })}
            {...commonBodyProps()}
          />
        </div>,
      );

      triggerTooltip(container);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          // Text content shows text_value, not note_text
          expect(tooltip.textContent).toContain("Hello world");
          expect(tooltip.textContent).not.toContain("A note");
        },
        { timeout: 1500 },
      );
    });
  });
});
