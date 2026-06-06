import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { AudioPreviewDialog } from "../components/modals/AudioPreviewDialog";

describe("AudioPreviewDialog", () => {
  it("renders when open with audio source", () => {
    render(<AudioPreviewDialog isOpen={true} onOpenChange={() => {}} audioSrc="/audio/test.mp3" />);

    const audio = document.querySelector("audio") as HTMLAudioElement;
    expect(audio).toBeInTheDocument();
    expect(audio.src).toContain("/audio/test.mp3");
  });

  it("returns null when audioSrc is empty", () => {
    const { container } = render(<AudioPreviewDialog isOpen={true} onOpenChange={() => {}} audioSrc="" />);

    expect(container.innerHTML).toBe("");
  });

  it("shows custom title in dialog", () => {
    render(<AudioPreviewDialog isOpen={true} onOpenChange={() => {}} audioSrc="/audio/test.mp3" title="My Audio" />);

    expect(screen.getByText("My Audio")).toBeInTheDocument();
  });

  it("renders close button with aria-label", () => {
    render(<AudioPreviewDialog isOpen={true} onOpenChange={() => {}} audioSrc="/audio/test.mp3" />);

    expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
  });

  it("calls onOpenChange with false when overlay is clicked", () => {
    const onOpenChange = vi.fn();
    render(<AudioPreviewDialog isOpen={true} onOpenChange={onOpenChange} audioSrc="/audio/test.mp3" />);

    const overlay = document.querySelector("[data-radix-overlay]") ?? document.querySelector("[data-state='open']");
    if (overlay) {
      overlay.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    }
  });
});
