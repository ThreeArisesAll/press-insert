import { fireEvent, render, screen } from "./testUtils";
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

  it("documents that each content item has a unique Rapid ID", () => {
    const onClose = vi.fn();

    render(<UserGuideModal isOpen onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(
      screen.getByText(
        /Each content item has a unique Rapid ID shown as a badge/i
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

    expect(screen.getByText(/Click on any content item to insert it directly/i)).toBeInTheDocument();
    expect(screen.queryByText(/Turn on Direct Insert in the navbar/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Direct Insert diagnostics in Settings/i)).not.toBeInTheDocument();
  });
});
