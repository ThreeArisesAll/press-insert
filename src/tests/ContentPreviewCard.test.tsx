import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { ContentPreviewCard } from "../components/modals/shared/ContentPreviewCard";
import { createContent } from "./helpers/contentFactory";

vi.mock("../utils/imageSrc", () => ({ resolveImageSrc: (path: string) => `resolved:${path}` }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "check_file_exists") return Promise.resolve(true);
    return Promise.resolve("data:image/png;base64,fallback");
  }),
}));

vi.mock("../components/modals/ImagePreviewDialog", () => ({
  default: ({ isOpen, imageSrc }: { isOpen: boolean; imageSrc: string }) =>
    isOpen ? <div data-testid="image-preview-dialog" data-src={imageSrc} /> : null,
}));

vi.mock("../components/modals/VideoPreviewDialog", () => ({
  default: ({ isOpen, videoSrc }: { isOpen: boolean; videoSrc: string }) =>
    isOpen ? <div data-testid="video-preview-dialog" data-src={videoSrc} /> : null,
}));

vi.mock("../components/modals/AudioPreviewDialog", () => ({
  default: ({ isOpen, audioSrc }: { isOpen: boolean; audioSrc: string }) =>
    isOpen ? <div data-testid="audio-preview-dialog" data-src={audioSrc} /> : null,
}));

describe("ContentPreviewCard", () => {
  // ---------------------------------------------------------------------------
  // Text content
  // ---------------------------------------------------------------------------

  it("renders text preview and rapid ID for text content", () => {
    const content = createContent({ content_type: "text", text_value: "Hello world", rapid_id: asContentId(42) });

    render(<ContentPreviewCard content={content} previewText="Hello world" rapidIdLabel="Rapid ID" />);

    expect(screen.getByText("Hello world")).toBeInTheDocument();
    expect(screen.getByText("Rapid ID: 42")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  it("shows only rapid ID when previewText is empty", () => {
    const content = createContent({ content_type: "text", text_value: null, rapid_id: asContentId(1) });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="ID" />);

    // Rapid ID should still show
    expect(screen.getByText("ID: 1")).toBeInTheDocument();
    // The text preview paragraph should not be rendered when previewText is empty
    // (the Rapid ID uses the same role, so check via the CSS class on the text preview)
    expect(screen.queryByTitle("")).not.toBeInTheDocument();
  });

  it("truncates long text preview", () => {
    const longText = "a".repeat(150);
    const content = createContent({ content_type: "text", text_value: longText });

    render(<ContentPreviewCard content={content} previewText={longText} rapidIdLabel="Rapid ID" />);

    const textElement = screen.getByText(`${"a".repeat(100)}...`);
    expect(textElement).toBeInTheDocument();
    expect(textElement).toHaveAttribute("title", longText);
  });

  // ---------------------------------------------------------------------------
  // Image content
  // ---------------------------------------------------------------------------

  it("renders image preview button and opens dialog on click", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png", rapid_id: asContentId(10) });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    const previewButton = await screen.findByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("img")).toHaveAttribute("src", "resolved:/img/photo.png");

    fireEvent.click(previewButton);

    expect(screen.getByTestId("image-preview-dialog")).toHaveAttribute("data-src", "resolved:/img/photo.png");
  });

  it("does not render image preview when file_path is null", () => {
    const content = createContent({ content_type: "file", file_path: null });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    // Should show DefaultThumbnail instead of a preview button
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    // Should still show rapid ID
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Video content
  // ---------------------------------------------------------------------------

  it("renders video preview button and opens dialog on click", async () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4", rapid_id: asContentId(20) });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    const previewButton = await screen.findByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("video")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("video-preview-dialog")).toHaveAttribute("data-src", "resolved:/vid/movie.mp4");
  });

  it("does not render video preview when file_path is null", () => {
    const content = createContent({ content_type: "file", file_path: null });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Audio content
  // ---------------------------------------------------------------------------

  it("renders audio preview button and opens dialog on click", async () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3", rapid_id: asContentId(30) });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    const previewButton = await screen.findByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("[data-testid='audio-thumbnail-play-icon']")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("audio-preview-dialog")).toHaveAttribute("data-src", "resolved:/audio/sound.mp3");
  });

  it("does not render audio preview when file_path is null", () => {
    const content = createContent({ content_type: "file", file_path: null });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // URL content (thumbnail)
  // ---------------------------------------------------------------------------

  it("renders thumbnail for url content type", () => {
    const content = createContent({
      content_type: "url",
      thumbnail_path: "/thumb/page.png",
      url_value: "https://example.com",
      rapid_id: asContentId(40),
    });

    const { container } = render(
      <ContentPreviewCard content={content} previewText="https://example.com" rapidIdLabel="Rapid ID" />,
    );

    const thumbnailImg = container.querySelector("img")!;
    expect(thumbnailImg).toHaveAttribute("src", "resolved:/thumb/page.png");
    // Should show the URL as previewText
    expect(screen.getByText("https://example.com")).toBeInTheDocument();
  });

  it("shows DefaultThumbnail when thumbnail_path is null for url type", () => {
    const content = createContent({ content_type: "url", thumbnail_path: null });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    // No thumbnail img to error out
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Media load failure
  // ---------------------------------------------------------------------------

  it("falls back to DefaultThumbnail when image load fails", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/broken.png" });

    const { container } = render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    const img = container.querySelector("img")!;
    expect(img).toBeTruthy();
    fireEvent.error(img);

    // After error, the image button should be gone and DefaultThumbnail shown
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // rapidIdLabel
  // ---------------------------------------------------------------------------

  it("shows custom rapidIdLabel", () => {
    const content = createContent({ content_type: "text", text_value: "test", rapid_id: asContentId(7) });

    render(<ContentPreviewCard content={content} previewText="test" rapidIdLabel="Custom Label" />);

    expect(screen.getByText("Custom Label: 7")).toBeInTheDocument();
  });

  it("falls back rapid_id to id when rapid_id is undefined", () => {
    const content = createContent({ id: asContentId(99), rapid_id: undefined });

    render(<ContentPreviewCard content={content} previewText="" rapidIdLabel="Rapid ID" />);

    expect(screen.getByText("Rapid ID: 99")).toBeInTheDocument();
  });
});
