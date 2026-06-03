/**
 * Integration tests for star button tooltip language switching
 *
 * Tests cover:
 * - Star button tooltip updates when language changes
 * - Memo comparison correctly detects resolveStarActionLabel changes
 * - Components re-render when locale changes
 *
 * @see src/components/ContentList/ContentItemBody.tsx - BaseContentItemBody
 * @see src/components/ContentList/TooltipComponents.tsx - ActionButtonTooltip
 */

import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { useI18n } from "../i18n";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";
import type { ContentItemActions } from "../components/ContentList/types";

vi.mock("../components/AiActions", async () => {
  const ReactModule = await import("react");
  const icon = ({ className }: { className?: string }) => <span className={className}>AI</span>;
  const MockAiActions = ReactModule.forwardRef(
    (_props: unknown, ref: React.Ref<{ runAiActionById: typeof vi.fn; closeOverlays: typeof vi.fn }>) => {
      ReactModule.useImperativeHandle(ref, () => ({ runAiActionById: vi.fn(), closeOverlays: vi.fn() }), []);
      return <button type="button">AI trigger</button>;
    },
  );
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

function createActions(): ContentItemActions {
  return {
    onToggleStar: vi.fn(),
    onEdit: vi.fn(),
    onInsert: vi.fn(async () => undefined),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    onApplyAiResult: vi.fn(async () => undefined),
    onSaveAsNewContent: vi.fn(),
    onSwapActivate: vi.fn(),
    onSwapExecute: vi.fn(),
  };
}

function createCommonBodyProps(overrides?: {
  resolveStarActionLabel?: (contentIds: number[]) => string;
  starActionTargetContentIds?: number[];
}) {
  return {
    isSelected: false,
    idLabelClassName: "",
    actions: createActions(),
    isStarUpdating: false,
    showContentItemTooltip: true,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    showActionButtons: true,
    starActionTargetContentIds: overrides?.starActionTargetContentIds ?? [1],
    resolveStarActionLabel: overrides?.resolveStarActionLabel ?? (() => "Star"),
    contentSortMode: "manual" as const,
    swapSourceContentId: null,
    starredCount: 2,
    nonStarredCount: 2,
    swapSourceIsStarred: null,
  };
}

function renderBodyWithLocaleSwitch(props: ReturnType<typeof createCommonBodyProps>, content: Content) {
  return render(
    <div data-content-id={content.id}>
      <BaseContentItemBody content={content} {...props} />
    </div>,
  );
}

function triggerTooltip(container: HTMLElement, contentId: number = 1) {
  const starButton = container.querySelector(`[data-content-id="${contentId}"] button[aria-label]`);
  if (starButton) {
    fireEvent.mouseEnter(starButton);
  }
}

describe("BaseContentItemBody star button tooltip language switching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("resolveStarActionLabel change detection", () => {
    it("re-renders when resolveStarActionLabel function reference changes", async () => {
      const content = createContent({ id: 1, is_starred: false });
      const resolveStarZh = () => "星标";
      const resolveStarEn = () => "Star";

      const { container, rerender } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: resolveStarZh },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("星标");
        },
        { timeout: 1500 },
      );

      act(() => {
        rerender(
          <div data-content-id={content.id}>
            <BaseContentItemBody
              content={content}
              {...createCommonBodyProps({ resolveStarActionLabel: resolveStarEn })}
            />
          </div>,
        );
      });

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Star");
        },
        { timeout: 1500 },
      );
    });

    it("displays correct tooltip for unstarred content in Chinese", async () => {
      const content = createContent({ id: 1, is_starred: false });
      const { container } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: () => "星标" },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("星标");
        },
        { timeout: 1500 },
      );
    });

    it("displays correct tooltip for starred content in Chinese", async () => {
      const content = createContent({ id: 1, is_starred: true });
      const { container } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: () => "取消星标" },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("取消星标");
        },
        { timeout: 1500 },
      );
    });

    it("displays correct tooltip for unstarred content in English", async () => {
      const content = createContent({ id: 1, is_starred: false });
      const { container } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: () => "Star" },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Star");
        },
        { timeout: 1500 },
      );
    });

    it("displays correct tooltip for starred content in English", async () => {
      const content = createContent({ id: 1, is_starred: true });
      const { container } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: () => "Unstar" },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Unstar");
        },
        { timeout: 1500 },
      );
    });

    it("displays Toggle Star Status tooltip for mixed star states", async () => {
      const content = createContent({ id: 1, is_starred: false });
      const { container } = renderBodyWithLocaleSwitch(
        { ...createCommonBodyProps(), resolveStarActionLabel: () => "Toggle Star Status" },
        content,
      );

      triggerTooltip(container, content.id);

      await waitFor(
        () => {
          const tooltip = screen.getByRole("tooltip");
          expect(tooltip.textContent).toBe("Toggle Star Status");
        },
        { timeout: 1500 },
      );
    });
  });

  describe("starActionTargetContentIds changes", () => {
    it("does not re-render when starActionTargetContentIds is same length and values", () => {
      const content = createContent({ id: 1, is_starred: false });
      const resolveStar = vi.fn(() => "Star");
      const props1 = createCommonBodyProps({ resolveStarActionLabel: resolveStar, starActionTargetContentIds: [1] });
      const props2 = createCommonBodyProps({ resolveStarActionLabel: resolveStar, starActionTargetContentIds: [1] });

      const { rerender } = render(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...props1} />
        </div>,
      );

      rerender(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...props2} />
        </div>,
      );

      expect(resolveStar).toHaveBeenCalledTimes(1);
    });
  });

  describe("memo comparison stability", () => {
    it("does not re-compute defaultStarActionLabel when resolveStarActionLabel stays same", () => {
      const content = createContent({ id: 1, is_starred: false });
      const resolveStar = vi.fn(() => "Star");
      const props = createCommonBodyProps({ resolveStarActionLabel: resolveStar });

      const { rerender } = render(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...props} />
        </div>,
      );

      expect(resolveStar).toHaveBeenCalledTimes(1);

      rerender(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...props} />
        </div>,
      );

      expect(resolveStar).toHaveBeenCalledTimes(1);
    });

    it("re-computes defaultStarActionLabel when resolveStarActionLabel changes reference", () => {
      const content = createContent({ id: 1, is_starred: false });
      const resolveStarZh = vi.fn(() => "星标");
      const resolveStarEn = vi.fn(() => "Star");
      const propsZh = createCommonBodyProps({ resolveStarActionLabel: resolveStarZh });
      const propsEn = createCommonBodyProps({ resolveStarActionLabel: resolveStarEn });

      const { rerender } = render(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...propsZh} />
        </div>,
      );

      expect(resolveStarZh).toHaveBeenCalledTimes(1);

      rerender(
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...propsEn} />
        </div>,
      );

      expect(resolveStarEn).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Integration: star button tooltip with I18nProvider locale switching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function LocaleSwitcher({
    resolveStarActionLabel,
    content,
  }: {
    resolveStarActionLabel: (contentIds: number[]) => string;
    content: Content;
  }) {
    const { locale, setLocale } = useI18n();
    return (
      <div>
        <span data-testid="current-locale">{locale}</span>
        <button data-testid="switch-to-zh" onClick={() => setLocale("zh-CN")}>
          Switch to Chinese
        </button>
        <button data-testid="switch-to-en" onClick={() => setLocale("en")}>
          Switch to English
        </button>
        <div data-content-id={content.id}>
          <BaseContentItemBody content={content} {...createCommonBodyProps({ resolveStarActionLabel })} />
        </div>
      </div>
    );
  }

  it("updates star button tooltip when locale changes via I18nProvider", async () => {
    const content = createContent({ id: 1, is_starred: false });
    const { container, rerender } = render(
      <LocaleSwitcher resolveStarActionLabel={(ids) => "Star"} content={content} />,
    );

    expect(screen.getByTestId("current-locale").textContent).toBe("en");

    triggerTooltip(container, content.id);

    await waitFor(
      () => {
        const tooltip = screen.getByRole("tooltip");
        expect(tooltip.textContent).toBe("Star");
      },
      { timeout: 1500 },
    );

    fireEvent.click(screen.getByTestId("switch-to-zh"));

    await waitFor(() => {
      expect(screen.getByTestId("current-locale").textContent).toBe("zh-CN");
    });

    rerender(<LocaleSwitcher resolveStarActionLabel={(ids) => "星标"} content={content} />);

    triggerTooltip(container, content.id);

    await waitFor(
      () => {
        const tooltip = screen.getByRole("tooltip");
        expect(tooltip.textContent).toBe("星标");
      },
      { timeout: 1500 },
    );
  });

  it("handles rapid locale switching without race conditions", async () => {
    const content = createContent({ id: 1, is_starred: false });
    const { container, rerender } = render(
      <LocaleSwitcher resolveStarActionLabel={(ids) => "Star"} content={content} />,
    );

    fireEvent.click(screen.getByTestId("switch-to-zh"));
    fireEvent.click(screen.getByTestId("switch-to-en"));
    fireEvent.click(screen.getByTestId("switch-to-zh"));

    rerender(<LocaleSwitcher resolveStarActionLabel={(ids) => "星标"} content={content} />);

    triggerTooltip(container, content.id);

    await waitFor(
      () => {
        const tooltip = screen.getByRole("tooltip");
        expect(tooltip.textContent).toBe("星标");
      },
      { timeout: 1500 },
    );
  });
});
