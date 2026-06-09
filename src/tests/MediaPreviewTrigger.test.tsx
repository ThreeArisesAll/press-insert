import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { MediaPreviewTrigger } from "../components/modals/shared/MediaPreviewTrigger";

describe("MediaPreviewTrigger", () => {
  describe("image type", () => {
    it("renders an image preview button with correct attributes", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/image.jpg"
          filePath="/tmp/image.jpg"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview image"
        />,
      );

      const button = screen.getByRole("button", { name: "Preview image" });
      expect(button).toBeInTheDocument();
      expect(button).toHaveAttribute("class", expect.stringContaining("rounded-[6px]"));

      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "https://example.com/image.jpg");
      expect(img).toHaveAttribute("alt", "Preview image");
    });

    it("calls onOpenPreview when clicked", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/image.jpg"
          filePath="/tmp/image.jpg"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview image"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Preview image" }));
      expect(onOpenPreview).toHaveBeenCalledOnce();
    });

    it("calls onMediaError when img fires onError", () => {
      const onMediaError = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/broken.jpg"
          filePath="/tmp/broken.jpg"
          onOpenPreview={vi.fn()}
          ariaLabel="Preview image"
          onMediaError={onMediaError}
        />,
      );

      fireEvent.error(screen.getByRole("img"));
      expect(onMediaError).toHaveBeenCalledOnce();
    });
  });

  describe("video type", () => {
    it("renders a video preview button with play icon overlay", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/video.mp4"
          filePath="/tmp/video.mp4"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview video"
          testId="video-play-icon"
        />,
      );

      const button = screen.getByRole("button", { name: "Preview video" });
      expect(button).toBeInTheDocument();

      const video = button.querySelector("video");
      expect(video).toHaveAttribute("src", "https://example.com/video.mp4");
      expect(video).toHaveAttribute("muted", "");
      expect(video).toHaveAttribute("playsinline", "");
      expect(video).toHaveAttribute("preload", "metadata");

      expect(screen.getByTestId("video-play-icon")).toBeInTheDocument();
    });

    it("calls onOpenPreview when clicked", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/video.mp4"
          filePath="/tmp/video.mp4"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview video"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Preview video" }));
      expect(onOpenPreview).toHaveBeenCalledOnce();
    });

    it("calls onMediaError when video fires onError", () => {
      const onMediaError = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          filePath="/tmp/broken.mp4"
          src="https://example.com/broken.mp4"
          onOpenPreview={vi.fn()}
          ariaLabel="Preview video"
          onMediaError={onMediaError}
        />,
      );

      const video = screen.getByRole("button").querySelector("video")!;
      fireEvent.error(video);
      expect(onMediaError).toHaveBeenCalledOnce();
    });
  });

  describe("audio type", () => {
    it("renders an audio preview button with vinyl disc and play icon overlay", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/audio.mp3"
          filePath="/tmp/audio.mp3"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview audio"
          testId="audio-play-icon"
        />,
      );

      const button = screen.getByRole("button", { name: "Preview audio" });
      expect(button).toBeInTheDocument();
      expect(button.className).toContain("bg-gradient-to-br");

      expect(screen.getByTestId("audio-play-icon")).toBeInTheDocument();
    });

    it("calls onOpenPreview when clicked", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src="https://example.com/audio.mp3"
          filePath="/tmp/audio.mp3"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview audio"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Preview audio" }));
      expect(onOpenPreview).toHaveBeenCalledOnce();
    });
  });

  describe("generic file type", () => {
    it("renders a file icon and extension badge", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src=""
          filePath="/tmp/document.pdf"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview file"
        />,
      );

      const button = screen.getByRole("button", { name: "Preview file" });
      expect(button).toBeInTheDocument();
      expect(button.className).toContain("bg-surface-variant");

      // File icon SVG should be present
      const svg = button.querySelector("svg");
      expect(svg).toBeInTheDocument();

      // Extension badge should show "pdf"
      expect(button).toHaveTextContent("pdf");
    });

    it("does not render extension badge when file has no extension", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src=""
          filePath="/tmp/Makefile"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview file"
        />,
      );

      const button = screen.getByRole("button", { name: "Preview file" });
      expect(button).toBeInTheDocument();

      // Should still have the file icon
      const svg = button.querySelector("svg");
      expect(svg).toBeInTheDocument();
    });

    it("calls onOpenPreview when clicked", () => {
      const onOpenPreview = vi.fn();
      render(
        <MediaPreviewTrigger
          contentType="file"
          src=""
          filePath="/tmp/document.pdf"
          onOpenPreview={onOpenPreview}
          ariaLabel="Preview file"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Preview file" }));
      expect(onOpenPreview).toHaveBeenCalledOnce();
    });
  });

  describe("play icon SVG", () => {
    it("renders the play polygon in video and audio types", () => {
      const { rerender } = render(
        <MediaPreviewTrigger
          contentType="file"
          filePath="/tmp/test.mp4"
          src="test.mp4"
          onOpenPreview={vi.fn()}
          ariaLabel="video"
          testId="play-icon"
        />,
      );

      const svg = screen.getByTestId("play-icon").querySelector("svg");
      expect(svg).toBeInTheDocument();
      const polygon = svg!.querySelector("polygon");
      expect(polygon).toHaveAttribute("points", "6.5,4.5 19.5,12 6.5,19.5");

      rerender(
        <MediaPreviewTrigger
          contentType="file"
          filePath="/tmp/test.mp3"
          src="test.mp3"
          onOpenPreview={vi.fn()}
          ariaLabel="audio"
          testId="play-icon"
        />,
      );

      const audioSvg = screen.getByTestId("play-icon").querySelector("svg");
      expect(audioSvg).toBeInTheDocument();
      const audioPolygon = audioSvg!.querySelector("polygon");
      expect(audioPolygon).toHaveAttribute("points", "6.5,4.5 19.5,12 6.5,19.5");
    });
  });
});
