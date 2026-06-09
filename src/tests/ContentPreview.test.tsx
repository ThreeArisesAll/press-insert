import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, act } from "./testUtils";
import { ContentPreview } from "../components/ContentList/ContentPreview";
import { ImagePreview } from "../components/ContentList/ImagePreview";
import { VideoPreview } from "../components/ContentList/VideoPreview";
import { AudioPreview } from "../components/ContentList/AudioPreview";
import { UrlPreview } from "../components/ContentList/UrlPreview";
import { TextPreview } from "../components/ContentList/TextPreview";
import { createContent } from "./helpers/contentFactory";

import { openExternalUrl } from "../utils/externalLinks";

vi.mock("../utils/imageSrc", () => ({ resolveImageSrc: (path: string) => `resolved:${path}` }));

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

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "check_file_exists") return Promise.resolve(true);
    if (cmd === "get_file_info") return Promise.resolve({ size: 2048 });
    return Promise.resolve("data:image/png;base64,fallback");
  }),
}));

vi.mock("../utils/externalLinks", () => ({ openExternalUrl: vi.fn() }));

// ============================================================
// ContentPreview (type dispatch)
// ============================================================

describe("ContentPreview", () => {
  it("renders ImagePreview for image content type", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    const { container } = render(
      <ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />,
    );

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(container.querySelector("img")).toHaveAttribute("src", "resolved:/img/photo.png");
  });

  it("renders VideoPreview for video content type", async () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    const { container } = render(
      <ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />,
    );

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(container.querySelector("video")).toHaveAttribute("src", "resolved:/vid/movie.mp4");
  });

  it("renders AudioPreview for audio content type", async () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3" });
    render(<ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(screen.getByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
  });

  it("renders UrlPreview for url content type", () => {
    const content = createContent({ content_type: "url", url_value: "https://example.com" });
    render(<ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />);

    expect(screen.getByText("https://example.com")).toBeInTheDocument();
  });

  it("renders TextPreview for text content type", () => {
    const content = createContent({ content_type: "text", text_value: "Hello world" });
    render(<ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />);

    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("applies h-full class when hasFullHeightMediaPreview is true", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    const { container } = render(
      <ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />,
    );

    const innerDiv = container.querySelector(".flex-1.min-w-0");
    expect(innerDiv?.className).toContain("h-full");
  });

  it("does not apply h-full class for text content without media", () => {
    const content = createContent({ content_type: "text", text_value: "Hello" });
    const { container } = render(
      <ContentPreview content={content} isSelected={false} showContentItemTooltip={false} />,
    );

    const innerDiv = container.querySelector(".flex-1.min-w-0");
    expect(innerDiv?.className).not.toContain("h-full");
  });
});

// ============================================================
// ImagePreview
// ============================================================

describe("ImagePreview", () => {
  it("renders image with resolved src", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    const { container } = render(<ImagePreview content={content} isSelected={false} />);

    expect(container.querySelector("img")).toHaveAttribute("src", "resolved:/img/photo.png");
  });

  it("renders preview button with correct aria-label", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    render(<ImagePreview content={content} isSelected={false} />);

    expect(screen.getByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
  });

  it("opens ImagePreviewDialog on click", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    render(<ImagePreview content={content} isSelected={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));

    expect(screen.getByTestId("image-preview-dialog")).toHaveAttribute("data-src", "resolved:/img/photo.png");
  });

  it("shows DefaultThumbnail when file_path is null for image", () => {
    const content = createContent({ content_type: "file", file_path: null });
    render(<ImagePreview content={content} isSelected={false} />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  it("shows note text when note_text is present", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png", note_text: "My note" });
    render(<ImagePreview content={content} isSelected={false} />);

    expect(screen.getByText("My note")).toBeInTheDocument();
  });

  it("applies selected text style when isSelected is true", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png", note_text: "Note" });
    render(<ImagePreview content={content} isSelected={true} />);

    const noteElement = screen.getByText("Note");
    expect(noteElement.className).toContain("text-foreground");
  });

  it("applies secondary text style when isSelected is false", () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png", note_text: "Note" });
    render(<ImagePreview content={content} isSelected={false} />);

    const noteElement = screen.getByText("Note");
    expect(noteElement.className).toContain("text-secondary");
  });

  it("falls back to data URL on image load error when invoke succeeds", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/broken.png" });
    const { container } = render(<ImagePreview content={content} isSelected={false} />);

    const img = container.querySelector("img")!;
    await act(async () => {
      fireEvent.error(img);
    });

    // Fallback data URL from invoke mock should be used
    expect(container.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,fallback");
  });

  it("displays filename and extension from file path", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    render(<ImagePreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(screen.getByText("photo.png")).toBeInTheDocument();
    expect(screen.getByText("png")).toBeInTheDocument();
  });

  it("displays file size after get_file_info resolves", async () => {
    const content = createContent({ content_type: "file", file_path: "/img/photo.png" });
    render(<ImagePreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(await screen.findByText("2.0 KB")).toBeInTheDocument();
  });
});

// ============================================================
// VideoPreview
// ============================================================

describe("VideoPreview", () => {
  it("renders video element with resolved src", () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    const { container } = render(<VideoPreview content={content} isSelected={false} />);

    expect(container.querySelector("video")).toHaveAttribute("src", "resolved:/vid/movie.mp4");
  });

  it("renders play icon overlay", () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    render(<VideoPreview content={content} isSelected={false} />);

    expect(screen.getByTestId("video-thumbnail-play-icon")).toBeInTheDocument();
  });

  it("opens VideoPreviewDialog on click", () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    render(<VideoPreview content={content} isSelected={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));

    expect(screen.getByTestId("video-preview-dialog")).toHaveAttribute("data-src", "resolved:/vid/movie.mp4");
  });

  it("shows DefaultThumbnail when file_path is null for video", () => {
    const content = createContent({ content_type: "file", file_path: null });
    render(<VideoPreview content={content} isSelected={false} />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  it("shows note text when note_text is present", () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4", note_text: "Video note" });
    render(<VideoPreview content={content} isSelected={false} />);

    expect(screen.getByText("Video note")).toBeInTheDocument();
  });

  it("falls back to DefaultThumbnail on video error", () => {
    const content = createContent({ content_type: "file", file_path: "/vid/broken.mp4" });
    const { container } = render(<VideoPreview content={content} isSelected={false} />);

    const video = container.querySelector("video")!;
    fireEvent.error(video);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  it("displays filename and extension from file path", async () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    render(<VideoPreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(screen.getByText("movie.mp4")).toBeInTheDocument();
    expect(screen.getByText("mp4")).toBeInTheDocument();
  });

  it("displays file size after get_file_info resolves", async () => {
    const content = createContent({ content_type: "file", file_path: "/vid/movie.mp4" });
    render(<VideoPreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(await screen.findByText("2.0 KB")).toBeInTheDocument();
  });
});

// ============================================================
// AudioPreview
// ============================================================

describe("AudioPreview", () => {
  it("renders audio preview button with play icon", () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3" });
    render(<AudioPreview content={content} isSelected={false} />);

    expect(screen.getByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
    expect(screen.getByTestId("audio-thumbnail-play-icon")).toBeInTheDocument();
  });

  it("opens AudioPreviewDialog on click", () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3" });
    render(<AudioPreview content={content} isSelected={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));

    expect(screen.getByTestId("audio-preview-dialog")).toHaveAttribute("data-src", "resolved:/audio/sound.mp3");
  });

  it("shows DefaultThumbnail when file_path is null for audio", () => {
    const content = createContent({ content_type: "file", file_path: null });
    render(<AudioPreview content={content} isSelected={false} />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  it("shows note text when note_text is present", () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3", note_text: "Audio note" });
    render(<AudioPreview content={content} isSelected={false} />);

    expect(screen.getByText("Audio note")).toBeInTheDocument();
  });

  it("applies selected text style when isSelected is true", () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3", note_text: "Note" });
    render(<AudioPreview content={content} isSelected={true} />);

    const noteElement = screen.getByText("Note");
    expect(noteElement.className).toContain("text-foreground");
  });

  it("displays filename and extension from file path", async () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3" });
    render(<AudioPreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(screen.getByText("sound.mp3")).toBeInTheDocument();
    expect(screen.getByText("mp3")).toBeInTheDocument();
  });

  it("displays file size after get_file_info resolves", async () => {
    const content = createContent({ content_type: "file", file_path: "/audio/sound.mp3" });
    render(<AudioPreview content={content} isSelected={false} />);

    await screen.findAllByRole("button", { name: "Click to preview file" });
    expect(await screen.findByText("2.0 KB")).toBeInTheDocument();
  });
});

// ============================================================
// UrlPreview
// ============================================================

describe("UrlPreview", () => {
  it("renders thumbnail image when thumbnail_path is present", () => {
    const content = createContent({
      content_type: "url",
      url_value: "https://example.com",
      thumbnail_path: "/thumb/page.png",
    });
    const { container } = render(<UrlPreview content={content} isSelected={false} />);

    expect(container.querySelector("img")).toHaveAttribute("src", "resolved:/thumb/page.png");
  });

  it("renders URL text", () => {
    const content = createContent({ content_type: "url", url_value: "https://example.com" });
    render(<UrlPreview content={content} isSelected={false} />);

    expect(screen.getByText("https://example.com")).toBeInTheDocument();
  });

  it("renders refresh button", () => {
    const content = createContent({
      content_type: "url",
      url_value: "https://example.com",
      thumbnail_path: "/thumb/page.png",
    });
    const { container } = render(<UrlPreview content={content} isSelected={false} />);

    // The refresh button is inside the thumbnail button, identified by its SVG icon
    const refreshButtons = container.querySelectorAll("button button");
    expect(refreshButtons.length).toBeGreaterThan(0);
  });

  it("shows DefaultThumbnail when thumbnail_path is null", () => {
    const content = createContent({ content_type: "url", url_value: "https://example.com", thumbnail_path: null });
    render(<UrlPreview content={content} isSelected={false} />);

    // No thumbnail img
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows note text when note_text is present", () => {
    const content = createContent({
      content_type: "url",
      url_value: "https://example.com",
      thumbnail_path: "/thumb/page.png",
      note_text: "URL note",
    });
    render(<UrlPreview content={content} isSelected={false} />);

    expect(screen.getByText("URL note")).toBeInTheDocument();
  });

  it("calls openExternalUrl on click", () => {
    const content = createContent({ content_type: "url", url_value: "https://example.com", thumbnail_path: null });
    render(<UrlPreview content={content} isSelected={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Click to open URL" }));

    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com");
  });
});

// ============================================================
// TextPreview
// ============================================================

describe("TextPreview", () => {
  it("renders text value", () => {
    const content = createContent({ content_type: "text", text_value: "Hello world" });
    render(<TextPreview content={content} isSelected={false} />);

    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("renders empty string when text_value is null", () => {
    const content = createContent({ content_type: "text", text_value: null });
    // createContent defaults text_value to "example" when null, so override explicitly
    content.text_value = null;
    const { container } = render(<TextPreview content={content} isSelected={false} />);

    const textElement = container.querySelector("p");
    expect(textElement?.textContent).toBe("");
  });

  it("shows note text when note_text is present", () => {
    const content = createContent({ content_type: "text", text_value: "Hello", note_text: "My note" });
    render(<TextPreview content={content} isSelected={false} />);

    expect(screen.getByText("My note")).toBeInTheDocument();
  });

  it("does not show note text when note_text is null", () => {
    const content = createContent({ content_type: "text", text_value: "Hello", note_text: null });
    const { container } = render(<TextPreview content={content} isSelected={false} />);

    // Only the preview text paragraph, no note span
    expect(container.querySelectorAll("p").length).toBe(1);
    expect(container.querySelector("span")).not.toBeInTheDocument();
  });

  it("applies selected style when isSelected is true", () => {
    const content = createContent({ content_type: "text", text_value: "Hello" });
    const { container } = render(<TextPreview content={content} isSelected={true} />);

    const textElement = container.querySelector("p");
    expect(textElement?.className).toContain("text-background");
  });

  it("applies mask style when note text is truncated", () => {
    const longNote = "a".repeat(50);
    const content = createContent({ content_type: "text", text_value: "Hello", note_text: longNote });
    const { container } = render(<TextPreview content={content} isSelected={false} />);

    const noteSpan = container.querySelector("span");
    expect(noteSpan?.style.maskImage).toBeTruthy();
  });

  it("does not apply mask style when note text is short", () => {
    const content = createContent({ content_type: "text", text_value: "Hello", note_text: "Short" });
    const { container } = render(<TextPreview content={content} isSelected={false} />);

    const noteSpan = container.querySelector("span");
    expect(noteSpan?.style.maskImage).toBeFalsy();
  });
});
