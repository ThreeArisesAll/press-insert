import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "./testUtils";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";

const mockRunAiActionById = vi.hoisted(() => vi.fn(() => true));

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

describe("ContentItemBody context menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens context menu with action items on right click", () => {
    const onToggleStar = vi.fn();
    const onEdit = vi.fn();
    const onInsert = vi.fn(async () => undefined);
    const onMove = vi.fn();
    const onDelete = vi.fn();

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent()}
          isSelected={false}
          idLabelClassName=""
          actions={{
            onToggleStar,
            onEdit,
            onInsert,
            onMove,
            onDelete,
            onApplyAiResult: vi.fn(async () => undefined),
            onSwapActivate: vi.fn(),
            onSwapExecute: vi.fn(),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
          starActionTargetContentIds={[1]}
          resolveStarActionLabel={() => "Star"}
          contentSortMode="manual"
          swapSourceContentId={null}
          swapSourceIsStarred={null}
          starredCount={1}
          nonStarredCount={1}
        />
      </div>,
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    expect(menu).toBeInTheDocument();
    const scoped = within(menu);
    expect(scoped.getAllByRole("button").map((button) => (button.textContent?.trim() ?? "").replace(/>$/, ""))).toEqual(
      ["Insert", "Star", "Edit", "Move to Another Library", "AI Actions", "Delete"],
    );
    expect(scoped.getByRole("button", { name: "Star" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Insert" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Move to Another Library" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "AI Actions" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("runs insert action from context menu", () => {
    const onInsert = vi.fn(async () => undefined);

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent()}
          isSelected={false}
          idLabelClassName=""
          actions={{
            onToggleStar: vi.fn(),
            onEdit: vi.fn(),
            onInsert,
            onMove: vi.fn(),
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
            onSwapActivate: vi.fn(),
            onSwapExecute: vi.fn(),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
          starActionTargetContentIds={[1]}
          resolveStarActionLabel={() => "Star"}
          contentSortMode="manual"
          swapSourceContentId={null}
          swapSourceIsStarred={null}
          starredCount={1}
          nonStarredCount={1}
        />
      </div>,
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    fireEvent.click(within(menu).getByRole("button", { name: "Insert" }));
    expect(onInsert).toHaveBeenCalledWith(1, [1]);
    expect(screen.queryByTestId("content-item-context-menu")).not.toBeInTheDocument();
  });

  it("runs move action from context menu", () => {
    const onMove = vi.fn();

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent()}
          isSelected={false}
          idLabelClassName=""
          actions={{
            onToggleStar: vi.fn(),
            onEdit: vi.fn(),
            onInsert: vi.fn(async () => undefined),
            onMove,
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
            onSwapActivate: vi.fn(),
            onSwapExecute: vi.fn(),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
          starActionTargetContentIds={[1]}
          resolveStarActionLabel={() => "Star"}
          contentSortMode="manual"
          swapSourceContentId={null}
          swapSourceIsStarred={null}
          starredCount={1}
          nonStarredCount={1}
        />
      </div>,
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    fireEvent.click(within(menu).getByRole("button", { name: "Move to Another Library" }));
    expect(onMove).toHaveBeenCalledWith(1, [1]);
    expect(screen.queryByTestId("content-item-context-menu")).not.toBeInTheDocument();
  });

  it("opens AI submenu and triggers selected AI action", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent()}
          isSelected={false}
          idLabelClassName=""
          actions={{
            onToggleStar: vi.fn(),
            onEdit: vi.fn(),
            onInsert: vi.fn(async () => undefined),
            onMove: vi.fn(),
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
            onSwapActivate: vi.fn(),
            onSwapExecute: vi.fn(),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
          starActionTargetContentIds={[1]}
          resolveStarActionLabel={() => "Star"}
          contentSortMode="manual"
          swapSourceContentId={null}
          swapSourceIsStarred={null}
          starredCount={1}
          nonStarredCount={1}
        />
      </div>,
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    fireEvent.mouseEnter(within(menu).getByRole("button", { name: "AI Actions" }));
    const submenu = screen.getByTestId("content-item-context-ai-submenu");
    expect(submenu).toBeInTheDocument();

    fireEvent.click(within(submenu).getByRole("button", { name: /Translation$/ }));
    expect(mockRunAiActionById).toHaveBeenCalledWith("builtin:translation");
    expect((host as HTMLElement).getAttribute("data-suppress-next-row-click")).toBe("true");
  });

  it("repositions menu and AI submenu to stay within viewport bounds", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 240 });

    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect() {
        const element = this as HTMLElement;
        const testId = element.dataset.testid;

        if (testId === "content-item-context-menu") {
          return {
            x: 300,
            y: 220,
            left: 300,
            top: 220,
            right: 476,
            bottom: 400,
            width: 176,
            height: 180,
            toJSON: () => ({}),
          } as DOMRect;
        }

        if (testId === "content-item-context-ai-submenu") {
          return {
            x: 300,
            y: 220,
            left: 300,
            top: 220,
            right: 476,
            bottom: 400,
            width: 176,
            height: 180,
            toJSON: () => ({}),
          } as DOMRect;
        }

        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 100,
          bottom: 40,
          width: 100,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect;
      });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent()}
          isSelected={false}
          idLabelClassName=""
          actions={{
            onToggleStar: vi.fn(),
            onEdit: vi.fn(),
            onInsert: vi.fn(async () => undefined),
            onMove: vi.fn(),
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
            onSwapActivate: vi.fn(),
            onSwapExecute: vi.fn(),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
          starActionTargetContentIds={[1]}
          resolveStarActionLabel={() => "Star"}
          contentSortMode="manual"
          swapSourceContentId={null}
          swapSourceIsStarred={null}
          starredCount={1}
          nonStarredCount={1}
        />
      </div>,
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 300, clientY: 220 });

    const menu = screen.getByTestId("content-item-context-menu");
    await waitFor(() => {
      expect(menu.style.left).toBe("136px");
      expect(menu.style.top).toBe("52px");
    });

    fireEvent.mouseEnter(within(menu).getByRole("button", { name: "AI Actions" }));
    const submenu = screen.getByTestId("content-item-context-ai-submenu");

    await waitFor(() => {
      expect(submenu.style.left).toBe("122px");
      expect(submenu.style.top).toBe("52px");
    });

    getBoundingClientRectSpy.mockRestore();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalInnerWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
  });
});
