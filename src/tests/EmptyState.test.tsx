import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { EmptyState } from "../components/EmptyState";

describe("EmptyState", () => {
  it("renders no-libraries type", () => {
    render(<EmptyState type="no-libraries" />);

    expect(screen.getByRole("heading", { level: 3 })).toBeInTheDocument();
  });

  it("renders no-contents type", () => {
    render(<EmptyState type="no-contents" />);

    expect(screen.getByRole("heading", { level: 3 })).toBeInTheDocument();
  });

  it("calls onCreateLibrary when button is clicked for no-libraries type", () => {
    const onCreateLibrary = vi.fn();
    render(<EmptyState type="no-libraries" onCreateLibrary={onCreateLibrary} />);

    const button = screen.getByRole("button");
    fireEvent.click(button);

    expect(onCreateLibrary).toHaveBeenCalledTimes(1);
  });

  it("calls onCreateContent when button is clicked for no-contents type", () => {
    const onCreateContent = vi.fn();
    render(<EmptyState type="no-contents" onCreateContent={onCreateContent} />);

    const button = screen.getByRole("button");
    fireEvent.click(button);

    expect(onCreateContent).toHaveBeenCalledTimes(1);
  });

  it("does not render create button when callback is not provided", () => {
    render(<EmptyState type="no-libraries" />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
