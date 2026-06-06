import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "./testUtils";
import { LoadingState, ContentItemSkeleton, LibraryItemSkeleton } from "../components/LoadingState";

describe("LoadingState", () => {
  it("renders spinner type by default", () => {
    const { container } = render(<LoadingState />);

    const spinner = container.querySelector(".animate-spin");
    expect(spinner).toBeInTheDocument();
  });

  it("renders a custom message", () => {
    render(<LoadingState message="Loading data..." />);

    expect(screen.getByText("Loading data...")).toBeInTheDocument();
  });

  it("renders skeleton type", () => {
    const { container } = render(<LoadingState type="skeleton" />);

    const skeletons = container.querySelectorAll(".animate-pulse");
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it("renders dots type", () => {
    const { container } = render(<LoadingState type="dots" />);

    const dots = container.querySelectorAll(".animate-pulse");
    expect(dots.length).toBeGreaterThan(0);
  });
});

describe("ContentItemSkeleton", () => {
  it("renders without crashing", () => {
    const { container } = render(<ContentItemSkeleton />);

    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});

describe("LibraryItemSkeleton", () => {
  it("renders without crashing", () => {
    const { container } = render(<LibraryItemSkeleton />);

    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });
});
