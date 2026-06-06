import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { ImagePreviewDialog } from "../components/modals/ImagePreviewDialog";

describe("ImagePreviewDialog", () => {
  it("renders when open with image source", () => {
    render(<ImagePreviewDialog isOpen={true} onOpenChange={() => {}} imageSrc="/img/test.png" />);

    const img = screen.getByRole("img");
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute("src", "/img/test.png");
  });

  it("returns null when imageSrc is empty", () => {
    const { container } = render(<ImagePreviewDialog isOpen={true} onOpenChange={() => {}} imageSrc="" />);

    expect(container.innerHTML).toBe("");
  });

  it("shows custom title in dialog", () => {
    render(<ImagePreviewDialog isOpen={true} onOpenChange={() => {}} imageSrc="/img/test.png" title="My Image" />);

    expect(screen.getByText("My Image")).toBeInTheDocument();
  });

  it("applies custom alt text to the image", () => {
    render(<ImagePreviewDialog isOpen={true} onOpenChange={() => {}} imageSrc="/img/test.png" alt="Photo of a cat" />);

    expect(screen.getByAltText("Photo of a cat")).toBeInTheDocument();
  });

  it("renders close button", () => {
    render(<ImagePreviewDialog isOpen={true} onOpenChange={() => {}} imageSrc="/img/test.png" />);

    expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
  });
});
