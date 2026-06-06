import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { VideoPreviewDialog } from "../components/modals/VideoPreviewDialog";

describe("VideoPreviewDialog", () => {
  it("renders when open with video source", () => {
    render(<VideoPreviewDialog isOpen={true} onOpenChange={() => {}} videoSrc="/video/test.mp4" />);

    const video = document.querySelector("video");
    expect(video).toBeInTheDocument();
    expect(video?.getAttribute("src")).toBe("/video/test.mp4");
  });

  it("returns null when videoSrc is empty", () => {
    const { container } = render(<VideoPreviewDialog isOpen={true} onOpenChange={() => {}} videoSrc="" />);

    expect(container.innerHTML).toBe("");
  });

  it("shows custom title in dialog", () => {
    render(<VideoPreviewDialog isOpen={true} onOpenChange={() => {}} videoSrc="/video/test.mp4" title="My Video" />);

    expect(screen.getByText("My Video")).toBeInTheDocument();
  });

  it("shows play icon overlay initially", () => {
    render(<VideoPreviewDialog isOpen={true} onOpenChange={() => {}} videoSrc="/video/test.mp4" />);

    expect(screen.getByTestId("video-preview-play-icon-overlay")).toBeInTheDocument();
  });

  it("renders close button", () => {
    render(<VideoPreviewDialog isOpen={true} onOpenChange={() => {}} videoSrc="/video/test.mp4" />);

    expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
  });
});
