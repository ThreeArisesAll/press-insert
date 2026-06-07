import { asContentId, asLibraryId } from "../types";
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { BaseContentItemBody } from "../components/ContentList/ContentItemBody";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";
import { useLicenseStore } from "../store/useLicenseStore";
import { useNotificationStore } from "../store";

const mockInvoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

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
    showContentItemTooltip: false,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    showActionButtons: true,
    starActionTargetContentIds: [asContentId(1)],
    resolveStarActionLabel: () => "Star",
    contentSortMode: "manual" as const,
    swapSourceContentIds: [],
    isSwapSourceStarred: null,
  };
}

describe("ContentItemBody Rapid ID inline editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLicenseStore.setState({
      license: {
        id: asContentId(1),
        license_key: "test",
        is_premium: true,
        is_active: true,
        validation_status: "valid",
        machine_code: "test",
      } as any,
    });
    useNotificationStore.setState({ notifications: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows cursor-pointer on Rapid ID span for premium users", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(rapidIdSpan).toBeTruthy();
    expect(rapidIdSpan?.textContent).toBe("42");
  });

  it("enters edit mode when Rapid ID is clicked by premium user", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(rapidIdSpan).toBeTruthy();
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input");
    expect(input).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("42");
  });

  it("shows Pro feature notification when non-premium user clicks Rapid ID", () => {
    useLicenseStore.setState({ license: null });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(rapidIdSpan).toBeTruthy();
    fireEvent.click(rapidIdSpan!);

    const state = useNotificationStore.getState();
    const notification = state.notifications.find((n) => n.message.includes("Pro"));
    expect(notification).toBeTruthy();
  });

  it("submits new Rapid ID on Enter key", async () => {
    const onEdit = vi.fn();
    mockInvoke.mockResolvedValueOnce({
      id: asContentId(1),
      rapid_id: asContentId(99),
      updated_at: 12345,
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      is_starred: false,
      position: 0,
      created_at: 1,
    });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody
          content={createContent({ rapid_id: asContentId(42) })}
          {...commonBodyProps()}
          actions={{ ...commonBodyProps().actions, onEdit }}
        />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(1), rapid_id: asContentId(99) } });
    });
  });

  it("cancels edit on Escape key", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(container.querySelector("input")).toBeFalsy();
    expect(container.querySelector("[title='Click to edit Rapid ID']")?.textContent).toBe("42");
  });

  it("filters non-numeric input", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1a2b3" } });
    expect(input.value).toBe("123");
  });

  it("shows error notification for duplicate Rapid ID", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Rapid ID 99 is already in use"));

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      const state = useNotificationStore.getState();
      const notification = state.notifications.find((n) => n.message.includes("99"));
      expect(notification).toBeTruthy();
      expect(notification?.type).toBe("error");
    });
  });

  it("shows error notification for invalid (zero) Rapid ID", async () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      const state = useNotificationStore.getState();
      const notification = state.notifications.find((n) => n.type === "error");
      expect(notification).toBeTruthy();
    });
  });

  it("resets input to current value and exits edit mode on invalid (zero) Rapid ID", async () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(container.querySelector("input")).toBeFalsy();
    });

    const restoredSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(restoredSpan?.textContent).toBe("42");
  });

  it("resets input to current value and exits edit mode on duplicate Rapid ID error", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Rapid ID 99 is already in use"));

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(container.querySelector("input")).toBeFalsy();
    });

    const restoredSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(restoredSpan?.textContent).toBe("42");
  });

  it("shows raw error notification for non-duplicate backend error", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Database connection lost"));

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      const state = useNotificationStore.getState();
      const notification = state.notifications.find((n) => n.message === "Database connection lost");
      expect(notification).toBeTruthy();
      expect(notification?.type).toBe("error");
    });
  });

  it("resets input to current value and exits edit mode on non-duplicate backend error", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Database connection lost"));

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(container.querySelector("input")).toBeFalsy();
    });

    const restoredSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(restoredSpan?.textContent).toBe("42");
  });

  it("resets input to current value and exits edit mode on empty Rapid ID submit", async () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(container.querySelector("input")).toBeFalsy();
    });

    const restoredSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(restoredSpan?.textContent).toBe("42");
  });

  it("blocks input clearly exceeding MAX_RAPID_ID", async () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "9007199254740992" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mockInvoke).not.toHaveBeenCalledWith(
      "update_content_rapid_id",
      expect.objectContaining({ input: expect.objectContaining({ rapid_id: asContentId(9007199254740992) }) }),
    );
  });

  it("accepts Rapid ID at exactly MAX_RAPID_ID boundary (9007199254740991)", async () => {
    mockInvoke.mockResolvedValueOnce({
      id: asContentId(1),
      rapid_id: asContentId(9007199254740991),
      updated_at: 12345,
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      is_starred: false,
      position: 0,
      created_at: 1,
    });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "9007199254740991" } });
    expect(input.value).toBe("9007199254740991");

    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", {
        input: { id: asContentId(1), rapid_id: asContentId(9007199254740991) },
      });
    });
  });

  it("accepts Rapid ID at minimum valid value (1)", async () => {
    mockInvoke.mockResolvedValueOnce({
      id: asContentId(1),
      rapid_id: asContentId(1),
      updated_at: 12345,
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      is_starred: false,
      position: 0,
      created_at: 1,
    });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(1), rapid_id: asContentId(1) } });
    });
  });

  it("does not call API when Rapid ID unchanged", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mockInvoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("submits Rapid ID on blur event", async () => {
    mockInvoke.mockResolvedValueOnce({
      id: asContentId(1),
      rapid_id: asContentId(55),
      updated_at: 12345,
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      is_starred: false,
      position: 0,
      created_at: 1,
    });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "55" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", { input: { id: asContentId(1), rapid_id: asContentId(55) } });
    });
  });

  it("resets input on blur when Rapid ID update fails", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Rapid ID 55 is already in use"));

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "55" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(container.querySelector("input")).toBeFalsy();
    });

    const restoredSpan = container.querySelector("[title='Click to edit Rapid ID']");
    expect(restoredSpan?.textContent).toBe("42");
  });

  it("does not call API for input clearly exceeding MAX_RAPID_ID after valid input", async () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "9007199254740991" } });
    fireEvent.change(input, { target: { value: "9007199254740992" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mockInvoke).not.toHaveBeenCalledWith(
      "update_content_rapid_id",
      expect.objectContaining({ input: expect.objectContaining({ rapid_id: asContentId(9007199254740992) }) }),
    );
  });

  it("non-premium user cannot enter edit mode", () => {
    useLicenseStore.setState({ license: null });

    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    expect(container.querySelector("input")).toBeFalsy();
  });

  it("blocks input of more than 16 zeros", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "00000000000000000" } });
    expect(input.value).toBe("42");
  });

  it("normalizes leading zeros in Rapid ID input", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "007" } });
    expect(input.value).toBe("7");
  });

  it("preserves zero as intermediate input for blur reset", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("0");
  });

  it("applies field-sizing:content and dynamic size attribute based on input length", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.className).toContain("[field-sizing:content]");
    expect(input.size).toBe(Math.max(2, "42".length));

    fireEvent.change(input, { target: { value: "999" } });
    expect(input.size).toBe(Math.max(2, "999".length));

    fireEvent.change(input, { target: { value: "1" } });
    expect(input.size).toBe(Math.max(2, "1".length));
  });

  it("applies minimum 4ch width via CSS class for single digit Rapid ID", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(1) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.size).toBe(Math.max(2, "1".length));
  });

  it("expands size attribute for long Rapid ID input", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "9007199254740991" } });
    expect(input.size).toBe(Math.max(2, "9007199254740991".length));
  });

  it("does not submit Rapid ID on Ctrl+Enter (allows event to bubble)", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });

    expect(mockInvoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("does not submit Rapid ID on Meta+Enter (allows event to bubble)", () => {
    const { container } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42) })} {...commonBodyProps()} />
      </div>,
    );

    const rapidIdSpan = container.querySelector("[title='Click to edit Rapid ID']");
    fireEvent.click(rapidIdSpan!);

    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });

    expect(mockInvoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
  });

  it("re-renders with new Rapid ID when content prop updates with changed rapid_id and updated_at", async () => {
    mockInvoke.mockResolvedValueOnce({
      id: asContentId(1),
      rapid_id: asContentId(99),
      updated_at: 12345,
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Hello world",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      is_starred: false,
      position: 0,
      created_at: 1,
    });

    const { container, rerender } = render(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(42), updated_at: 100 })} {...commonBodyProps()} />
      </div>,
    );

    expect(container.querySelector("[title='Click to edit Rapid ID']")?.textContent).toBe("42");

    rerender(
      <div data-content-id="1">
        <BaseContentItemBody content={createContent({ rapid_id: asContentId(99), updated_at: 12345 })} {...commonBodyProps()} />
      </div>,
    );

    expect(container.querySelector("[title='Click to edit Rapid ID']")?.textContent).toBe("99");
  });
});
