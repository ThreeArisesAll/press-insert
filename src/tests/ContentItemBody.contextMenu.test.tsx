import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { Content } from "../types";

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
      { id: "builtin:writing_improve", label: "Writing Improve", icon },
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
    note_image_path: overrides?.note_image_path ?? null,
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
            onMove,
            onDelete,
            onApplyAiResult: vi.fn(async () => undefined),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
        />
      </div>
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    expect(menu).toBeInTheDocument();
    const scoped = within(menu);
    expect(scoped.getByRole("button", { name: "Star" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Move to Another Library" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "AI Actions" })).toBeInTheDocument();
    expect(scoped.getByRole("button", { name: "Delete" })).toBeInTheDocument();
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
            onMove,
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
        />
      </div>
    );

    const host = container.querySelector("[data-content-id='1']");
    expect(host).toBeTruthy();
    fireEvent.contextMenu(host as Element, { clientX: 120, clientY: 100 });

    const menu = screen.getByTestId("content-item-context-menu");
    fireEvent.click(within(menu).getByRole("button", { name: "Move to Another Library" }));
    expect(onMove).toHaveBeenCalledWith(1);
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
            onMove: vi.fn(),
            onDelete: vi.fn(),
            onApplyAiResult: vi.fn(async () => undefined),
          }}
          isStarUpdating={false}
          showContentItemTooltip={false}
          aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG}
          showActionButtons={true}
        />
      </div>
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
  });
});
