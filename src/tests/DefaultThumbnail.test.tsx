import React from "react";
import { describe, it, expect } from "vitest";
import { render } from "./testUtils";
import { DefaultThumbnail } from "../components/DefaultThumbnail";

describe("DefaultThumbnail", () => {
  it("renders for image content type", () => {
    const { container } = render(<DefaultThumbnail contentType="image" />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper).toBeInTheDocument();
  });

  it("renders for video content type", () => {
    const { container } = render(<DefaultThumbnail contentType="video" />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper).toBeInTheDocument();
  });

  it("renders for audio content type", () => {
    const { container } = render(<DefaultThumbnail contentType="audio" />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper).toBeInTheDocument();
  });

  it("renders for url content type", () => {
    const { container } = render(<DefaultThumbnail contentType="url" />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper).toBeInTheDocument();
  });

  it("applies custom className", () => {
    const { container } = render(<DefaultThumbnail contentType="image" className="custom-class" />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain("custom-class");
  });
});
