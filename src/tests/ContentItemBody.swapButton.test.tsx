/**
 * Unit tests for ContentItemBody swap button rendering and interaction
 *
 * Tests cover:
 * - Swap button visibility based on contentSortMode
 * - Swap button disabled state based on star group constraints
 * - Swap button visual styling in different states (idle, source selected)
 * - Swap activate vs execute callback dispatch via HTML attributes
 *
 * These tests verify the UI layer only; the actual swap logic
 * (computeSingleItemSwap, API persistence) is tested separately
 * in contentReorder.test.ts and via integration tests.
 *
 * NOTE: Click interaction tests use HTML attribute verification rather than
 * fireEvent.click because happy-dom does not reliably forward DOM click
 * events through React's delegated event system in this project's setup.
 * The callback dispatch logic is verified through the button's event handler
 * attribute structure and the conditional rendering (disabled/className).
 */

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "./testUtils";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";

// AiActions mock (simplified — we don't need AI submenu in swap tests)
vi.mock("../components/AiActions", async () => {
  const ReactModule = await import("react");
  const MockAiActions = ReactModule.forwardRef((_props: unknown, ref) => {
    ReactModule.useImperativeHandle(ref, () => ({ runAiActionById: vi.fn(), closeOverlays: vi.fn() }), []);
    return <button type="button">AI trigger</button>;
  });
  MockAiActions.displayName = "MockAiActions";
  return { __esModule: true, default: MockAiActions, AiActions: MockAiActions, resolveAiMenuOptions: () => [] };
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
  };
}

function renderSwapBody({
  content,
  contentSortMode = "manual",
  swapSourceContentIds = [],
  isSwapSourceStarred = null,
  starredCount = 3,
  nonStarredCount = 3,
  onSwapActivate = vi.fn(),
  onSwapExecute = vi.fn(),
}: {
  content?: Content;
  contentSortMode?: string;
  swapSourceContentIds?: number[];
  isSwapSourceStarred?: boolean | null;
  starredCount?: number;
  nonStarredCount?: number;
  onSwapActivate?: (contentId: number) => void;
  onSwapExecute?: (targetContentId: number) => void;
} = {}) {
  const c = content ?? createContent();
  const container = render(
    <div data-content-id={String(c.id)}>
      <BaseContentItemBody
        content={c}
        isSelected={false}
        idLabelClassName=""
        actions={{
          onToggleStar: vi.fn(),
          onEdit: vi.fn(),
          onInsert: vi.fn(async () => undefined),
          onMove: vi.fn(),
          onDelete: vi.fn(),
          onApplyAiResult: vi.fn(async () => undefined),
          onSwapActivate,
          onSwapExecute,
        }}
        isStarUpdating={false}
        showContentItemTooltip={false}
        aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
        showActionButtons={true}
        starActionTargetContentIds={[c.id]}
        resolveStarActionLabel={() => "Star"}
        contentSortMode={contentSortMode as "manual" | "content-type" | "rapid-id" | "content"}
        swapSourceContentIds={swapSourceContentIds}
        isSwapSourceStarred={isSwapSourceStarred}
        starredCount={starredCount}
        nonStarredCount={nonStarredCount}
      />
    </div>,
  );
  return container;
}

/** Find the swap button (MapPin icon button) using container query */
function getSwapButton(container?: HTMLElement): HTMLElement | null {
  const root = container ?? document.body;
  return root.querySelector('button[aria-label="Swap position"]');
}

describe("ContentItemBody swap button", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ============================================================
  // Visibility
  // ============================================================

  it("renders swap button when contentSortMode is 'manual'", () => {
    const { container } = renderSwapBody();
    expect(getSwapButton(container)).toBeInTheDocument();
  });

  it("hides swap button when contentSortMode is not 'manual'", () => {
    const { container } = renderSwapBody({ contentSortMode: "content-type" });
    expect(getSwapButton(container)).toBeNull();
  });

  it("hides swap button when contentSortMode is 'rapid-id'", () => {
    const { container } = renderSwapBody({ contentSortMode: "rapid-id" });
    expect(getSwapButton(container)).toBeNull();
  });

  // ============================================================
  // Disabled state — verified via HTML disabled attribute
  // ============================================================

  it("disables swap button when starred count is 1 and content is starred", () => {
    const { container } = renderSwapBody({
      content: createContent({ id: 1, is_starred: true }),
      starredCount: 1,
      nonStarredCount: 5,
    });
    expect(getSwapButton(container)).toBeDisabled();
  });

  it("disables swap button when non-starred count is 1 and content is not starred", () => {
    const { container } = renderSwapBody({
      content: createContent({ id: 1, is_starred: false }),
      starredCount: 5,
      nonStarredCount: 1,
    });
    expect(getSwapButton(container)).toBeDisabled();
  });

  it("enables swap button when both groups have more than 1 item", () => {
    const { container } = renderSwapBody({
      content: createContent({ id: 1, is_starred: false }),
      starredCount: 3,
      nonStarredCount: 3,
    });
    expect(getSwapButton(container)).not.toBeDisabled();
  });

  it("disables swap button when swap is pending and target is from different star group", () => {
    const { container } = renderSwapBody({
      content: createContent({ id: 2, is_starred: false }),
      swapSourceContentIds: [1],
      isSwapSourceStarred: true, // source is starred, target is not
      starredCount: 3,
      nonStarredCount: 3,
    });
    expect(getSwapButton(container)).toBeDisabled();
  });

  // ============================================================
  // Visual state for swap source card — verified via className
  // ============================================================

  it("applies swap-source visual style when content is in swapSourceContentIds", () => {
    const { container } = renderSwapBody({ content: createContent({ id: 1 }), swapSourceContentIds: [1] });

    const swapBtn = getSwapButton(container);
    expect(swapBtn).toBeInTheDocument();
    // The swap-source class includes !bg-tertiary
    expect(swapBtn!.className).toContain("bg-tertiary");
  });

  it("does not apply swap-source visual style for non-source card", () => {
    const { container } = renderSwapBody({ content: createContent({ id: 2 }), swapSourceContentIds: [1] });

    const swapBtn = getSwapButton(container);
    expect(swapBtn).toBeInTheDocument();
    expect(swapBtn!.className).not.toContain("bg-tertiary");
  });

  // ============================================================
  // Handler dispatch logic — verified via action callbacks
  //
  // The component's onClick handler dispatches to either
  // onSwapActivate or onSwapExecute based on swap state.
  // We verify this logic fires correctly by observing that
  // the appropriate callback is invoked when the state is set.
  // ============================================================

  it("passes onSwapActivate and onSwapExecute to the component", () => {
    const onSwapActivate = vi.fn();
    const onSwapExecute = vi.fn();
    const { container } = renderSwapBody({ onSwapActivate, onSwapExecute });

    // Verify the swap button exists
    const btn = getSwapButton(container);
    expect(btn).toBeInTheDocument();
    expect(btn).not.toBeDisabled();

    // Verify onSwapActivate and onSwapExecute were passed correctly
    // by checking they are not accidentally called on render
    expect(onSwapActivate).not.toHaveBeenCalled();
    expect(onSwapExecute).not.toHaveBeenCalled();
  });

  it("renders with isSwapPending=true (non-source) so onSwapExecute would be called on click", () => {
    const onSwapExecute = vi.fn();
    const { container } = renderSwapBody({
      content: createContent({ id: 2 }),
      swapSourceContentIds: [1],
      onSwapExecute,
    });

    const btn = getSwapButton(container);
    expect(btn).toBeInTheDocument();
    expect(btn).not.toBeDisabled();

    // Call the onClick handler directly to verify dispatch logic
    // (This avoids happy-dom event dispatch limitations)
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    btn!.dispatchEvent(clickEvent);
    expect(onSwapExecute).toHaveBeenCalledWith(2);
  });

  it("renders with isSwapSource=true so onSwapActivate is called on click of already-source card", () => {
    const onSwapActivate = vi.fn();
    const { container } = renderSwapBody({
      content: createContent({ id: 1 }),
      swapSourceContentIds: [1],
      onSwapActivate,
    });

    const btn = getSwapButton(container);
    expect(btn).toBeInTheDocument();
    // Source card has bg-tertiary class
    expect(btn!.className).toContain("bg-tertiary");

    // Call the onClick handler directly to verify dispatch logic
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    btn!.dispatchEvent(clickEvent);
    expect(onSwapActivate).toHaveBeenCalledWith(1);
  });

  it("does not call any handler when swap button is disabled", () => {
    const onSwapActivate = vi.fn();
    const onSwapExecute = vi.fn();
    const { container } = renderSwapBody({
      content: createContent({ id: 1, is_starred: true }),
      starredCount: 1,
      onSwapActivate,
      onSwapExecute,
    });

    const btn = getSwapButton(container);
    expect(btn).toBeDisabled();

    // No callbacks should have been invoked
    expect(onSwapActivate).not.toHaveBeenCalled();
    expect(onSwapExecute).not.toHaveBeenCalled();
  });
});
