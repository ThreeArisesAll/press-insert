import React from "react";
import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ContentList } from "../components/ContentList";
import type { Content } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { useContentDataStore } from "../store/useContentDataStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useModalStore } from "../store/useModalStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../utils/insertExecution", async () => {
  const actual = await vi.importActual<typeof import("../utils/insertExecution")>("../utils/insertExecution");
  return {
    ...actual,
    executeContentInsert: vi.fn().mockResolvedValue(null),
    executeOrderedContentInsert: vi.fn().mockResolvedValue(null),
  };
});

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    rapid_id: overrides?.rapid_id ?? overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Example",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    audio_path: overrides?.audio_path ?? null,
    note_text: overrides?.note_text ?? null,
    tags: overrides?.tags ?? [],
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? 1,
    updated_at: overrides?.updated_at ?? 1,
  };
}

function findOverlayElement(container: HTMLElement): HTMLElement | null {
  return container.ownerDocument.querySelector("[data-radix-dialog-overlay]");
}

function findOverlayByBgClass(): HTMLElement | null {
  const overlays = document.querySelectorAll('[data-state="open"]');
  for (const el of overlays) {
    if (el.getAttribute("role") === "dialog") continue;
    if (el.className && typeof el.className === "string" && el.className.includes("bg-black")) {
      return el as HTMLElement;
    }
  }
  return null;
}

describe("ContentList preview overlay close preserves selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockImplementation((command, args) => {
      if (command === "update_content_starred") {
        const input = (args as { input?: { id: number; is_starred: boolean } } | undefined)?.input;
        const currentContents = useContentDataStore.getState().contents;
        const target = currentContents.find((content) => content.id === input?.id) ?? currentContents[0];
        return Promise.resolve({ ...target, is_starred: input?.is_starred ?? !target.is_starred, updated_at: 2 });
      }
      return Promise.resolve(undefined);
    });
    useSelectionStore.getState().clearSelection();
    useModalStore.getState().closeAllModals();
    useContentDataStore.setState({ contents: [], selectedContentId: null });
    useLibraryStore.setState({ selectedLibraryId: 1 });
    useInputModeStore.setState({ inputMode: "normal" });
  });

  function renderContentList(customContents: Content[]) {
    useContentDataStore.setState({ contents: customContents, selectedContentId: null });
    useLibraryStore.setState({ selectedLibraryId: 1 });
    useInputModeStore.setState({ inputMode: "normal" });

    return render(
      <ContentList contents={customContents} libraryId={1} height={360} aiEngineConfig={DEFAULT_AI_ENGINE_CONFIG} />,
    );
  }

  function openPreviewAndCloseViaOverlay(buttonName: string, dialogName: string, container: HTMLElement) {
    const previewButton = screen.getByRole("button", { name: buttonName });
    fireEvent.pointerDown(previewButton);
    fireEvent.click(previewButton);

    const previewDialog = screen.getByRole("dialog", { name: dialogName });
    expect(previewDialog).toBeInTheDocument();

    const overlay = findOverlayByBgClass() ?? findOverlayElement(container);
    if (overlay) {
      fireEvent.mouseDown(overlay);
      fireEvent.click(overlay);
    } else {
      fireEvent.mouseDown(previewDialog);
      fireEvent.click(previewDialog);
    }
  }

  it.each([
    {
      label: "image",
      content: createContent({ id: 10, rapid_id: 10, content_type: "image", image_path: "C:/tmp/preview-img.png" }),
      buttonName: "Click to preview image",
      dialogName: "Image Preview",
    },
    {
      label: "video",
      content: createContent({ id: 11, rapid_id: 11, content_type: "video", video_path: "C:/tmp/preview-vid.mp4" }),
      buttonName: "Click to preview video",
      dialogName: "Video Preview",
    },
    {
      label: "audio",
      content: createContent({ id: 12, rapid_id: 12, content_type: "audio", audio_path: "C:/tmp/preview-aud.mp3" }),
      buttonName: "Click to preview audio",
      dialogName: "Audio Preview",
    },
  ])(
    "preserves single selection when closing $label preview via overlay click",
    async ({ content, buttonName, dialogName }) => {
      const peer = createContent({ id: 20, rapid_id: 20, content_type: "text", text_value: "Peer item" });
      const { container } = renderContentList([content, peer]);

      useSelectionStore.getState().selectSingle(content.id, "content-list");
      useContentDataStore.getState().setSelectedContentId(content.id);
      const expectedIds = [content.id];

      expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);

      openPreviewAndCloseViaOverlay(buttonName, dialogName, container);

      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
      });

      expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);
      expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    },
  );

  it.each([
    {
      label: "image",
      content: createContent({ id: 10, rapid_id: 10, content_type: "image", image_path: "C:/tmp/preview-img.png" }),
      buttonName: "Click to preview image",
      dialogName: "Image Preview",
    },
    {
      label: "video",
      content: createContent({ id: 11, rapid_id: 11, content_type: "video", video_path: "C:/tmp/preview-vid.mp4" }),
      buttonName: "Click to preview video",
      dialogName: "Video Preview",
    },
    {
      label: "audio",
      content: createContent({ id: 12, rapid_id: 12, content_type: "audio", audio_path: "C:/tmp/preview-aud.mp3" }),
      buttonName: "Click to preview audio",
      dialogName: "Audio Preview",
    },
  ])(
    "preserves multi-selection when closing $label preview via overlay click",
    async ({ content, buttonName, dialogName }) => {
      const peer1 = createContent({ id: 20, rapid_id: 20, content_type: "text", text_value: "Peer 1" });
      const peer2 = createContent({ id: 30, rapid_id: 30, content_type: "text", text_value: "Peer 2" });
      const { container } = renderContentList([content, peer1, peer2]);

      useSelectionStore.getState().selectSingle(content.id, "content-list");
      useSelectionStore.getState().toggleWithCtrl(peer1.id, "content-list");
      useSelectionStore.getState().toggleWithCtrl(peer2.id, "content-list");
      useContentDataStore.getState().setSelectedContentId(peer2.id);
      const expectedIds = [content.id, peer1.id, peer2.id];

      expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);

      openPreviewAndCloseViaOverlay(buttonName, dialogName, container);

      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: dialogName })).not.toBeInTheDocument();
      });

      expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);
      expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    },
  );

  it("preserves selection when closing image preview via overlay with no prior selection", async () => {
    const content = createContent({ id: 10, rapid_id: 10, content_type: "image", image_path: "C:/tmp/preview.png" });
    const peer = createContent({ id: 20, rapid_id: 20, content_type: "text", text_value: "Peer" });
    const { container } = renderContentList([content, peer]);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);

    openPreviewAndCloseViaOverlay("Click to preview image", "Image Preview", container);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
  });

  it("preserves multi-selection when closing video preview via overlay with mixed content types", async () => {
    const imageContent = createContent({ id: 10, rapid_id: 10, content_type: "image", image_path: "C:/tmp/img.png" });
    const videoContent = createContent({ id: 11, rapid_id: 11, content_type: "video", video_path: "C:/tmp/vid.mp4" });
    const audioContent = createContent({ id: 12, rapid_id: 12, content_type: "audio", audio_path: "C:/tmp/aud.mp3" });
    const textContent = createContent({ id: 13, rapid_id: 13, content_type: "text", text_value: "Text item" });
    const { container } = renderContentList([imageContent, videoContent, audioContent, textContent]);

    useSelectionStore.getState().selectSingle(imageContent.id, "content-list");
    useSelectionStore.getState().toggleWithCtrl(videoContent.id, "content-list");
    useSelectionStore.getState().toggleWithCtrl(audioContent.id, "content-list");
    useContentDataStore.getState().setSelectedContentId(audioContent.id);
    const expectedIds = [imageContent.id, videoContent.id, audioContent.id];

    openPreviewAndCloseViaOverlay("Click to preview video", "Video Preview", container);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Video Preview" })).not.toBeInTheDocument();
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
  });

  it("preserves selection when closing preview via close button", async () => {
    const content = createContent({ id: 10, rapid_id: 10, content_type: "image", image_path: "C:/tmp/preview.png" });
    const peer = createContent({ id: 20, rapid_id: 20, content_type: "text", text_value: "Peer" });
    renderContentList([content, peer]);

    useSelectionStore.getState().selectSingle(content.id, "content-list");
    useSelectionStore.getState().toggleWithCtrl(peer.id, "content-list");
    useContentDataStore.getState().setSelectedContentId(peer.id);
    const expectedIds = [content.id, peer.id];

    const previewButton = screen.getByRole("button", { name: "Click to preview image" });
    fireEvent.pointerDown(previewButton);
    fireEvent.click(previewButton);

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    const closeButton = screen.getByRole("button", { name: "Close preview" });
    fireEvent.click(closeButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });

    expect(useSelectionStore.getState().selectedContentIds).toEqual(expectedIds);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
  });

  it("still clears selection when clicking blank area of the list container", () => {
    const content1 = createContent({ id: 1, rapid_id: 1, content_type: "text", text_value: "Item 1" });
    const content2 = createContent({ id: 2, rapid_id: 2, content_type: "text", text_value: "Item 2" });
    const { container } = renderContentList([content1, content2]);

    useSelectionStore.getState().selectSingle(content1.id, "content-list");
    useSelectionStore.getState().toggleWithCtrl(content2.id, "content-list");
    useContentDataStore.getState().setSelectedContentId(content2.id);

    expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2]);

    const listContainer = container.querySelector('[data-testid="content-list-container"]');
    expect(listContainer).not.toBeNull();

    fireEvent.mouseDown(listContainer!, { target: listContainer! });

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
  });
});
