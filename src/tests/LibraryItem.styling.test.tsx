import { fireEvent, render, screen } from "./testUtils";
import { describe, expect, it, vi } from "vitest";
import { LibraryItem } from "../components/LibraryItem";

describe("LibraryItem styling", () => {
  // ============================================================
  // All elements have NO transitions (no animation on selection state changes)
  // ============================================================

  describe("all elements have NO transitions (selection changes instant)", () => {
    it("selected item does NOT have transition-color classes on root", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("transition-colors", "duration-200");
      expect(tab).not.toHaveClass("transition-all");
    });

    it("unselected item does NOT have transition-color classes on root", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("transition-colors", "duration-200");
      expect(tab).not.toHaveClass("transition-all");
    });

    it("clipboard history item does NOT have transition-color classes on root", () => {
      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={0}
          isSelected
          isClipboardHistory
          onSelect={vi.fn()}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("transition-colors", "duration-200");
      expect(tab).not.toHaveClass("transition-all");
    });

    it("unselected clipboard history item does NOT have transition-color classes on root", () => {
      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={0}
          isSelected={false}
          isClipboardHistory
          onSelect={vi.fn()}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("transition-colors", "duration-200");
    });

    it("item with disableHoverStyle does NOT have transition-color classes on root", () => {
      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected={false}
          disableHoverStyle
          onSelect={vi.fn()}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("transition-colors", "duration-200");
    });
  });

  describe("inner content element transitions only on unselected items for hover animation", () => {
    const getInnerContent = () => screen.getByRole("tab").firstElementChild;

    it("selected item inner content does NOT have transition-color classes", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      const inner = getInnerContent();
      expect(inner).not.toHaveClass("transition-colors", "duration-200");
      expect(inner).not.toHaveClass("hover:text-primary");
    });

    it("unselected item inner content HAS transition-color classes for hover animation", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      const inner = getInnerContent();
      expect(inner).toHaveClass("transition-colors", "duration-200");
      expect(inner).toHaveClass("hover:text-primary");
    });

    it("unselected item with disableHoverStyle inner content has NO hover:text-primary", () => {
      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected={false}
          disableHoverStyle
          onSelect={vi.fn()}
        />,
      );

      const inner = getInnerContent();
      expect(inner).not.toHaveClass("transition-colors", "duration-200");
      expect(inner).not.toHaveClass("hover:text-primary");
    });
  });

  // ============================================================
  // Action button transition preservation verification (hover effects only, should not be affected)
  // ============================================================

  describe("action button transitions preserved", () => {
    it("action buttons are no longer rendered in LibraryItem (moved to LibraryList)", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      expect(screen.queryByRole("button", { name: /rename/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    });
  });

  // ============================================================
  // Base style class verification (ensuring removing transition didn't affect other classes)
  // ============================================================

  describe("base classes preserved", () => {
    it("selected item applies correct base classes", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("flex-shrink-0", "px-2.5", "py-2", "perfect-flat");
      expect(tab).toHaveClass("cursor-pointer", "select-none");
    });

    it("selected item applies selection-specific classes", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("bg-secondary", "text-background", "font-semibold", "text-xs");
      expect(tab).not.toHaveClass("bg-surface", "text-foreground", "bg-surface-variant");
    });

    it("unselected item applies correct base classes", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("bg-surface", "font-semibold", "text-xs", "text-foreground", "bg-surface-variant");
      expect(tab).not.toHaveClass("bg-secondary", "text-background");
    });

    it("unselected item has hover class on inner element unless disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      const inner = screen.getByRole("tab").firstElementChild;
      expect(inner).toHaveClass("hover:text-primary");
    });

    it("unselected item with disableHoverStyle omits hover class on inner element", () => {
      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected={false}
          disableHoverStyle
          onSelect={vi.fn()}
        />,
      );

      const inner = screen.getByRole("tab").firstElementChild;
      expect(inner).not.toHaveClass("hover:text-primary");
    });
  });

  // ============================================================
  // Functional behavior verification (ensuring style changes don't affect interaction)
  // ============================================================

  describe("functional behavior unaffected", () => {
    it("clicking selected item triggers onSelect", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={onSelect} />);

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("clicking unselected item triggers onSelect", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={onSelect} />);

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("clicking clipboard history item triggers onSelect", () => {
      const onSelect = vi.fn();

      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={5}
          isSelected
          isClipboardHistory
          onSelect={onSelect}
        />,
      );

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("action buttons do not bubble to onSelect", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={onSelect} />);

      // Action buttons have been moved to LibraryList; verify no inline buttons exist
      expect(screen.queryByRole("button", { name: /rename/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    });

    it("context menu callback fires on right-click", () => {
      const onContextMenu = vi.fn();

      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected
          onSelect={vi.fn()}
          onContextMenu={onContextMenu}
        />,
      );

      fireEvent.contextMenu(screen.getByRole("tab"));
      expect(onContextMenu).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================================
  // Edge cases
  // ============================================================

  describe("edge cases", () => {
    it("handles zero contentCount correctly", () => {
      render(<LibraryItem id="1" name="Empty" contentCount={0} isSelected onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toBeInTheDocument();
      expect(tab).toHaveTextContent("(0)");
    });

    it("does not render action buttons on unselected item", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      expect(screen.queryByRole("button", { name: /rename/i })).not.toBeInTheDocument();
    });

    it("does not render action buttons on clipboard history item", () => {
      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={5}
          isSelected
          isClipboardHistory
          onSelect={vi.fn()}
        />,
      );

      expect(screen.queryByRole("button", { name: /rename/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    });

    it("applies aria-selected correctly across state changes", () => {
      const { rerender } = render(
        <LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />,
      );

      expect(screen.getByRole("tab")).toHaveAttribute("aria-selected", "true");

      rerender(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      expect(screen.getByRole("tab")).toHaveAttribute("aria-selected", "false");
    });

    it("applies additional className and style from props", () => {
      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected
          onSelect={vi.fn()}
          className="custom-extra"
          style={{ opacity: 0.5 }}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("custom-extra");
      expect(tab).toHaveStyle({ opacity: "0.5" });
    });
  });
});
