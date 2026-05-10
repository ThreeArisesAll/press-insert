/**
 * Unit tests for Tooltip component
 *
 * Tests cover:
 * - Component rendering and initial state
 * - Mouse hover interactions (show/hide)
 * - Configurable delay timing
 * - ARIA accessibility attributes
 * - Props handling (placement, delay, content, className)
 *
 * @see src/components/Tooltip.tsx - Custom tooltip implementation
 */

import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "./testUtils";
import { Tooltip } from "../components/Tooltip";

// ============================================================================
// Test Helper Components
// ============================================================================

/**
 * Simple button component for testing tooltip triggers
 * Uses forwardRef to work with React 19's stricter ref handling
 */
import React from "react";

const TestButton = React.forwardRef<HTMLButtonElement, { label?: string }>(
  ({ label = "Trigger" }, ref) => {
    return (
      <button type="button" ref={ref}>
        {label}
      </button>
    );
  }
);
TestButton.displayName = "TestButton";

// ============================================================================
// Test Suite
// ============================================================================

describe("Tooltip", () => {
  const createDomRect = (rect: {
    top: number;
    left: number;
    width: number;
    height: number;
  }): DOMRect =>
    ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    } as DOMRect);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ========================================================================
  // Rendering Tests
  // ========================================================================

  describe("rendering", () => {
    it("should render children element", () => {
      render(
        <Tooltip content="Test tooltip">
          <TestButton />
        </Tooltip>
      );

      expect(screen.getByRole("button")).toBeInTheDocument();
    });

    it("should not show tooltip content initially", () => {
      render(
        <Tooltip content="Test tooltip">
          <TestButton />
        </Tooltip>
      );

      // Tooltip content should not be visible in the document initially
      expect(screen.queryByText("Test tooltip")).not.toBeInTheDocument();
    });

    it("should render with string content", async () => {
      render(
        <Tooltip content="String content" delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        // Use act to wrap state updates
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          // Wait a bit for state to update
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText("String content")).toBeInTheDocument();
    });

    it("should render with ReactNode content", async () => {
      const complexContent = (
        <div>
          <strong>Bold text</strong>
          <span>Regular text</span>
        </div>
      );

      render(
        <Tooltip content={complexContent} delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText("Bold text")).toBeInTheDocument();
      expect(screen.getByText("Regular text")).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Interaction Tests
  // ========================================================================

  describe("mouse interactions", () => {
    it("should show tooltip on mouse enter", async () => {
      render(
        <Tooltip content="Hover tooltip" delay={0}>
          <TestButton />
        </Tooltip>
      );

      // Initially hidden
      expect(screen.queryByText("Hover tooltip")).not.toBeInTheDocument();

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      // Tooltip should now be visible
      expect(screen.getByText("Hover tooltip")).toBeInTheDocument();
    });

    it("should hide tooltip on mouse leave", async () => {
      render(
        <Tooltip content="Hide tooltip" delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      // Show tooltip first
      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText("Hide tooltip")).toBeInTheDocument();

      // Hide tooltip — enters fade-out animation (200ms before unmount)
      if (wrapper) {
        await act(async () => {
          fireEvent.mouseLeave(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 250));
        });
      }

      expect(screen.queryByText("Hide tooltip")).not.toBeInTheDocument();
    });
  });

  // ========================================================================
  // Placement Tests
  // ========================================================================

  describe("placement", () => {
    const placements: Array<"top" | "bottom" | "left" | "right"> = [
      "top",
      "bottom",
      "left",
      "right",
    ];

    it.each(placements)("should render with %s placement", async (placement) => {
      render(
        <Tooltip content={`${placement} tooltip`} placement={placement} delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText(`${placement} tooltip`)).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Accessibility Tests
  // ========================================================================

  describe("accessibility", () => {
    it("should add aria-describedby to wrapper element", () => {
      render(
        <Tooltip content="Accessible tooltip">
          <TestButton />
        </Tooltip>
      );

      const wrapper = screen.getByRole("button").parentElement;

      // The wrapper should have aria-describedby pointing to tooltip
      expect(wrapper).toHaveAttribute("aria-describedby");
    });

    it('should add role="tooltip" to tooltip element', async () => {
      render(
        <Tooltip content="Tooltip role" delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toBeInTheDocument();
      expect(tooltip).toHaveTextContent("Tooltip role");
    });

    it("should preserve original child props", () => {
      render(
        <Tooltip content="Test">
          <TestButton label="Custom Label" />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      expect(trigger).toHaveTextContent("Custom Label");
    });
  });

  // ========================================================================
  // Edge Cases
  // ========================================================================

  describe("edge cases", () => {
    it("should handle empty content gracefully", async () => {
      render(
        <Tooltip content="" delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      // Should handle empty content without crashing
      expect(trigger).toBeInTheDocument();
    });

    it("should handle very long content", async () => {
      const longContent = "A".repeat(1000);

      render(
        <Tooltip content={longContent} delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText(longContent)).toBeInTheDocument();
    });

    it("should handle special characters in content", async () => {
      const specialContent = '<script>alert("xss")</script> & "quotes"';

      render(
        <Tooltip content={specialContent} delay={0}>
          <TestButton />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      // Content should be rendered as text, not executed
      const tooltip = screen.getByText(/script/);
      expect(tooltip).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Integration Scenarios
  // ========================================================================

  describe("integration scenarios", () => {
    it("should work with multiple tooltips on same page", async () => {
      render(
        <>
          <Tooltip content="First tooltip" delay={0}>
            <TestButton label="Button 1" />
          </Tooltip>
          <Tooltip content="Second tooltip" delay={0}>
            <TestButton label="Button 2" />
          </Tooltip>
        </>
      );

      const buttons = screen.getAllByRole("button");
      expect(buttons).toHaveLength(2);

      // Hover first button
      const wrapper1 = buttons[0].parentElement;
      if (wrapper1) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper1);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.getByText("First tooltip")).toBeInTheDocument();

      // Hover second button
      if (wrapper1) {
        await act(async () => {
          fireEvent.mouseLeave(wrapper1);
          await new Promise((resolve) => setTimeout(resolve, 250));
        });
      }

      const wrapper2 = buttons[1].parentElement;
      if (wrapper2) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper2);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      expect(screen.queryByText("First tooltip")).not.toBeInTheDocument();
      expect(screen.getByText("Second tooltip")).toBeInTheDocument();
    });

    it("should handle different viewport sizes", async () => {
      // Mock a small viewport
      Object.defineProperty(window, "innerWidth", {
        writable: true,
        configurable: true,
        value: 400,
      });
      Object.defineProperty(window, "innerHeight", {
        writable: true,
        configurable: true,
        value: 300,
      });

      render(
        <Tooltip content="Tooltip text for small viewport" placement="top" delay={0}>
          <TestButton label="Test" />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      // Tooltip should still be visible even in small viewport
      expect(screen.getByText("Tooltip text for small viewport")).toBeInTheDocument();

      // Reset viewport
      Object.defineProperty(window, "innerWidth", {
        writable: true,
        configurable: true,
        value: 1024,
      });
      Object.defineProperty(window, "innerHeight", {
        writable: true,
        configurable: true,
        value: 768,
      });
    });

    it("should keep a vertical placement near viewport edge before showing", async () => {
      Object.defineProperty(window, "innerWidth", {
        writable: true,
        configurable: true,
        value: 320,
      });
      Object.defineProperty(window, "innerHeight", {
        writable: true,
        configurable: true,
        value: 240,
      });

      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function mockRect() {
          if (this.tagName === "BUTTON") {
            return createDomRect({
              top: 4,
              left: 130,
              width: 40,
              height: 24,
            });
          }

          if ((this as HTMLElement).getAttribute("role") === "tooltip") {
            return createDomRect({
              top: 0,
              left: 0,
              width: 120,
              height: 40,
            });
          }

          return createDomRect({
            top: 0,
            left: 0,
            width: 0,
            height: 0,
          });
        }
      );

      render(
        <Tooltip content="Edge tooltip" placement="top" delay={0}>
          <TestButton label="Edge" />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      const tooltip = screen.getByRole("tooltip");
      expect(tooltip.className).toMatch(/tooltip-(top|bottom)/);
      expect(tooltip.className).not.toContain("tooltip-left");
      expect(tooltip.className).not.toContain("tooltip-right");
      expect(tooltip.style.top).not.toBe("0px");
      expect(tooltip.style.left).not.toBe("0px");
    });

    it("should recompute position on scroll while visible", async () => {
      let triggerTop = 120;

      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function mockRect() {
          if (this.tagName === "BUTTON") {
            return createDomRect({
              top: triggerTop,
              left: 100,
              width: 40,
              height: 24,
            });
          }

          if ((this as HTMLElement).getAttribute("role") === "tooltip") {
            return createDomRect({
              top: 0,
              left: 0,
              width: 120,
              height: 32,
            });
          }

          return createDomRect({
            top: 0,
            left: 0,
            width: 0,
            height: 0,
          });
        }
      );

      render(
        <Tooltip content="Scroll tooltip" placement="top" delay={0}>
          <TestButton label="Scroll trigger" />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      const tooltip = screen.getByRole("tooltip");
      const initialTop = Number.parseFloat(tooltip.style.top);

      triggerTop = 220;

      await act(async () => {
        fireEvent.scroll(window);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      const updatedTop = Number.parseFloat(tooltip.style.top);
      expect(updatedTop).toBeGreaterThan(initialTop);
    });

    it("should keep vertical placement preference even when horizontal has less ideal overflow", async () => {
      Object.defineProperty(window, "innerWidth", {
        writable: true,
        configurable: true,
        value: 320,
      });
      Object.defineProperty(window, "innerHeight", {
        writable: true,
        configurable: true,
        value: 200,
      });

      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        function mockRect() {
          if (this.tagName === "BUTTON") {
            return createDomRect({
              top: 90,
              left: 140,
              width: 24,
              height: 20,
            });
          }

          if ((this as HTMLElement).getAttribute("role") === "tooltip") {
            return createDomRect({
              top: 0,
              left: 0,
              width: 120,
              height: 150,
            });
          }

          return createDomRect({
            top: 0,
            left: 0,
            width: 0,
            height: 0,
          });
        }
      );

      render(
        <Tooltip content="Tall tooltip" placement="top" delay={0}>
          <TestButton label="Tall" />
        </Tooltip>
      );

      const trigger = screen.getByRole("button");
      const wrapper = trigger.parentElement;

      if (wrapper) {
        await act(async () => {
          fireEvent.mouseEnter(wrapper);
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      }

      const tooltip = screen.getByRole("tooltip");
      expect(tooltip.className).toMatch(/tooltip-(top|bottom)/);
      expect(tooltip.className).not.toContain("tooltip-left");
      expect(tooltip.className).not.toContain("tooltip-right");
    });
  });
});
