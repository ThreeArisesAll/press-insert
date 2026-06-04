/**
 * Unit tests for LibraryItem isDisabled prop
 *
 * Covers the isDisabled prop added in commit 63e5f51:
 * - isDisabled is visual-only; onSelect is still called (parent controls behavior)
 * - aria-disabled attribute is set correctly
 * - Visual styling when disabled (cursor-not-allowed, opacity-40)
 * - Inner element hover classes omitted when disabled
 * - Default value (isDisabled defaults to false)
 */

import React from "react";
import { fireEvent, render, screen } from "./testUtils";
import { describe, expect, it, vi } from "vitest";
import { LibraryItem } from "../components/LibraryItem";

describe("LibraryItem isDisabled prop", () => {
  // ============================================================
  // Click behavior
  // ============================================================

  describe("click behavior", () => {
    it("calls onSelect even when disabled (isDisabled is visual-only; parent controls behavior)", () => {
      const onSelect = vi.fn();

      render(
        <LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={onSelect} />,
      );

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("triggers onSelect when not disabled and clicked", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={onSelect} />);

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("calls onSelect when disabled even if also selected", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected isDisabled onSelect={onSelect} />);

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("calls onSelect when disabled and is clipboard history", () => {
      const onSelect = vi.fn();

      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={5}
          isSelected={false}
          isClipboardHistory
          isDisabled
          onSelect={onSelect}
        />,
      );

      fireEvent.click(screen.getByRole("tab"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================================
  // Keyboard behavior
  // ============================================================

  describe("keyboard behavior", () => {
    it("calls onSelect on Enter even when disabled (visual-only)", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected isDisabled onSelect={onSelect} />);

      const tab = screen.getByRole("tab");
      fireEvent.keyDown(tab, { key: "Enter" });
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("calls onSelect on Space even when disabled (visual-only)", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected isDisabled onSelect={onSelect} />);

      const tab = screen.getByRole("tab");
      fireEvent.keyDown(tab, { key: " " });
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("does not trigger onSelect on Arrow keys when disabled", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected isDisabled onSelect={onSelect} />);

      const tab = screen.getByRole("tab");
      fireEvent.keyDown(tab, { key: "ArrowRight" });
      fireEvent.keyDown(tab, { key: "ArrowLeft" });
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  // ============================================================
  // aria-disabled attribute
  // ============================================================

  describe("aria-disabled attribute", () => {
    it("sets aria-disabled when isDisabled is true", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveAttribute("aria-disabled", "true");
    });

    it("does not set aria-disabled when isDisabled is false", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveAttribute("aria-disabled");
    });

    it("does not set aria-disabled when isDisabled is false and isSelected is true", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveAttribute("aria-disabled");
    });
  });

  // ============================================================
  // Visual styling
  // ============================================================

  describe("visual styling when disabled", () => {
    it("applies cursor-not-allowed when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("cursor-not-allowed");
    });

    it("applies opacity-40 when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("opacity-40");
    });

    it("applies bg-surface and text-foreground-variant when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("bg-surface", "text-foreground-variant");
    });

    it("does NOT apply cursor-pointer when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("cursor-pointer");
    });

    it("does NOT apply bg-secondary or text-background when disabled even if isSelected is true", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveClass("bg-secondary", "text-background");
      // Disabled styles take precedence
      expect(tab).toHaveClass("cursor-not-allowed", "opacity-40", "bg-surface", "text-foreground-variant");
    });

    it("preserves base classes when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const tab = screen.getByRole("tab");
      expect(tab).toHaveClass("flex-shrink-0", "px-2.5", "py-2", "perfect-flat", "focus:outline-none", "select-none");
    });
  });

  // ============================================================
  // Inner element hover classes
  // ============================================================

  describe("inner element hover classes disabled", () => {
    it("omits hover:text-primary on inner element when disabled", () => {
      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} isDisabled onSelect={vi.fn()} />);

      const inner = screen.getByRole("tab").firstElementChild;
      expect(inner).not.toHaveClass("hover:text-primary");
      expect(inner).not.toHaveClass("transition-colors", "duration-200");
    });

    it("omits hover:text-primary on inner element when disabled even if combined with disableHoverStyle", () => {
      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected={false}
          isDisabled
          disableHoverStyle
          onSelect={vi.fn()}
        />,
      );

      const inner = screen.getByRole("tab").firstElementChild;
      expect(inner).not.toHaveClass("hover:text-primary");
      expect(inner).not.toHaveClass("transition-colors", "duration-200");
    });
  });

  // ============================================================
  // Default value (backward compatibility)
  // ============================================================

  describe("default value", () => {
    it("defaults isDisabled to false when not provided", () => {
      const onSelect = vi.fn();

      render(<LibraryItem id="1" name="Library A" contentCount={3} isSelected={false} onSelect={onSelect} />);

      const tab = screen.getByRole("tab");
      // Should behave as enabled - no disabled styling or attributes
      expect(tab).not.toHaveAttribute("aria-disabled");
      expect(tab).not.toHaveClass("cursor-not-allowed");
      expect(tab).not.toHaveClass("opacity-40");
      expect(tab).toHaveClass("cursor-pointer");
    });

    it("defaults to enabled for clipboard history item without isDisabled prop", () => {
      const onSelect = vi.fn();

      render(
        <LibraryItem
          id="clipboard"
          name="Clipboard"
          contentCount={5}
          isSelected={false}
          isClipboardHistory
          onSelect={onSelect}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveAttribute("aria-disabled");
      fireEvent.click(tab);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("respects explicit isDisabled={false} prop", () => {
      const onSelect = vi.fn();

      render(
        <LibraryItem
          id="1"
          name="Library A"
          contentCount={3}
          isSelected={false}
          isDisabled={false}
          onSelect={onSelect}
        />,
      );

      const tab = screen.getByRole("tab");
      expect(tab).not.toHaveAttribute("aria-disabled");
      expect(tab).not.toHaveClass("cursor-not-allowed");
      fireEvent.click(tab);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });
});
