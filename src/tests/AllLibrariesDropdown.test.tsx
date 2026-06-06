import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { AllLibrariesDropdown } from "../components/LibraryList/AllLibrariesDropdown";
import type { Library } from "../components/LibraryList/types";

const libraries: Library[] = [
  { id: "lib-1", name: "Snippets", contentCount: 5 },
  { id: "lib-2", name: "Templates", contentCount: 3 },
  { id: "lib-3", name: "Clipboard", contentCount: 10, isClipboardHistory: true },
];

describe("AllLibrariesDropdown", () => {
  it("renders the toggle button", () => {
    render(
      <AllLibrariesDropdown
        isOpen={false}
        libraries={libraries}
        selectedLibraryId="lib-1"
        onToggle={vi.fn()}
        onSelectLibrary={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /library list/i })).toBeInTheDocument();
  });

  it("shows library list when open", () => {
    render(
      <AllLibrariesDropdown
        isOpen={true}
        libraries={libraries}
        selectedLibraryId="lib-1"
        onToggle={vi.fn()}
        onSelectLibrary={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Snippets")).toBeInTheDocument();
    expect(screen.getByText("Templates")).toBeInTheDocument();
  });

  it("highlights the selected library", () => {
    render(
      <AllLibrariesDropdown
        isOpen={true}
        libraries={libraries}
        selectedLibraryId="lib-1"
        onToggle={vi.fn()}
        onSelectLibrary={vi.fn()}
      />,
    );

    const selectedButton = screen.getByRole("button", { name: /Snippets/ });
    expect(selectedButton.className).toContain("bg-secondary");
  });

  it("calls onSelectLibrary when a library is clicked", () => {
    const onSelectLibrary = vi.fn();
    render(
      <AllLibrariesDropdown
        isOpen={true}
        libraries={libraries}
        selectedLibraryId="lib-1"
        onToggle={vi.fn()}
        onSelectLibrary={onSelectLibrary}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Templates/ }));

    expect(onSelectLibrary).toHaveBeenCalledWith("lib-2");
  });

  it("calls onToggle when toggle button is clicked", () => {
    const onToggle = vi.fn();
    render(
      <AllLibrariesDropdown
        isOpen={false}
        libraries={libraries}
        selectedLibraryId="lib-1"
        onToggle={onToggle}
        onSelectLibrary={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /library list/i }));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
