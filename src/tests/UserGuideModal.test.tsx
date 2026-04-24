import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UserGuideModal } from "../components/modals/UserGuideModal";

describe("UserGuideModal", () => {
  it("returns checked preference when closing", () => {
    const onClose = vi.fn();

    render(<UserGuideModal isOpen onClose={onClose} />);

    const checkbox = screen.getByRole("checkbox", {
      name: /don't show user guide on next startup/i,
    });
    fireEvent.click(checkbox);

    fireEvent.click(screen.getByLabelText("Close"));

    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("uses default hide preference when opened", () => {
    const onClose = vi.fn();

    render(<UserGuideModal isOpen onClose={onClose} defaultHideOnStartup />);

    const checkbox = screen.getByRole("checkbox", {
      name: /don't show user guide on next startup/i,
    });
    expect(checkbox).toBeChecked();
  });

  it("documents that target app content acceptance is not pre-judged", () => {
    const onClose = vi.fn();

    render(<UserGuideModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(
      screen.getByText(
        /Whether the current target app accepts text, image, video, or audio is determined by that app, not by Press Insert\./i
      )
    ).toBeInTheDocument();
  });

  it("documents Direct Insert without a separate enable step", () => {
    const onClose = vi.fn();

    render(<UserGuideModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.getByText(/In other apps, type tokens such as/i)).toBeInTheDocument();
    expect(screen.queryByText(/Turn on Direct Insert in the navbar/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Direct Insert diagnostics in Settings/i)).not.toBeInTheDocument();
  });
});
