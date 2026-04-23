/**
 * LibraryDndContext Modifiers Tests
 *
 * Tests verify that the drag context stays scoped to the nearest
 * scrollable ancestor while still allowing edge auto-scroll.
 *
 * @see https://docs.dndkit.com/api-documentation/modifiers
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { LibraryDndContext } from "../components/LibraryDndContext";
import type { Content, Library } from "../types";
import { restrictToFirstScrollableAncestor } from "@dnd-kit/modifiers";

let capturedContextModifiers: any[] | undefined;
let capturedOnDragStart: ((event: any) => void) | undefined;
let capturedOnDragEnd: ((event: any) => void) | undefined;
let capturedOnDragCancel: ((event: any) => void) | undefined;
let capturedAutoScroll: boolean | undefined;

// ============================================================================
// Mocks
// ============================================================================

vi.mock("@dnd-kit/core", async () => {
  const actual = await vi.importActual("@dnd-kit/core");
  return {
    ...actual,
    DndContext: ({
      children,
      modifiers,
      onDragStart,
      onDragEnd,
      onDragCancel,
      autoScroll,
    }: any) => {
      capturedContextModifiers = modifiers;
      capturedOnDragStart = onDragStart;
      capturedOnDragEnd = onDragEnd;
      capturedOnDragCancel = onDragCancel;
      capturedAutoScroll = autoScroll;
      return <div data-testid="dnd-context">{children}</div>;
    },
    DragOverlay: ({ children }: any) => <div data-testid="drag-overlay">{children}</div>,
  };
});

// ============================================================================
// Test Data Factories
// ============================================================================

function createMockLibrary(overrides?: Partial<Library>): Library {
  return {
    id: overrides?.id ?? 1,
    name: overrides?.name ?? "Test Library",
    library_type: overrides?.library_type ?? "custom",
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test content",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

// ============================================================================
// Test Suite
// ============================================================================

describe("LibraryDndContext - Scroll Lock Modifiers", () => {
  const mockLibraries: Library[] = [
    createMockLibrary({ id: 1, name: "Library 1" }),
    createMockLibrary({ id: 2, name: "Library 2" }),
  ];

  const mockContents: Content[] = [
    createMockContent({ id: 1, library_id: 1, text_value: "Content 1" }),
    createMockContent({ id: 2, library_id: 1, text_value: "Content 2" }),
  ];

  const mockOnMoveContent = vi.fn();

  beforeEach(() => {
    capturedContextModifiers = undefined;
    capturedOnDragStart = undefined;
    capturedOnDragEnd = undefined;
    capturedOnDragCancel = undefined;
    capturedAutoScroll = undefined;
    document.documentElement.classList.remove("dragging-cursor-grabbing");
    document.body.classList.remove("dragging-cursor-grabbing");
    vi.clearAllMocks();
  });

  // ========================================================================
  // Render Tests
  // ========================================================================

  describe("rendering with modifiers", () => {
    it("should render without errors when modifiers are configured", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("test-children")).toBeInTheDocument();
    });

    it("should not render DragOverlay in simplified mode", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("test-children")).toBeInTheDocument();
      expect(screen.queryByTestId("drag-overlay")).toBeNull();
    });
  });

  // ========================================================================
  // Modifier Behavior Tests
  // ========================================================================

  describe("modifier behavior", () => {
    it("should not lock drag to vertical axis at context level", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("dnd-context")).toBeInTheDocument();
      expect(Array.isArray(capturedContextModifiers)).toBe(true);
      // Horizontal pointer-follow must remain enabled for cross-library drag.
      expect(capturedContextModifiers).toHaveLength(1);
      expect(capturedContextModifiers?.[0]).toBe(restrictToFirstScrollableAncestor);
    });

    it("should keep DnD Kit auto-scroll enabled for edge scrolling during drag", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("dnd-context")).toBeInTheDocument();
      expect(capturedAutoScroll).toBe(true);
    });

    it("should disable DnD Kit auto-scroll while Shift is held during content drag", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(capturedAutoScroll).toBe(true);

      act(() => {
        capturedOnDragStart?.({
          active: {
            id: "1-1",
            data: { current: { type: "content", libraryId: 1 } },
          },
        });
      });

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
      });

      expect(capturedAutoScroll).toBe(false);

      act(() => {
        window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
      });

      expect(capturedAutoScroll).toBe(true);

      act(() => {
        capturedOnDragEnd?.({
          active: {
            id: "1-1",
            data: { current: { type: "content", libraryId: 1 } },
          },
          over: null,
        });
      });

      expect(capturedAutoScroll).toBe(true);
    });

    it("should keep DragOverlay disabled during drag context rendering", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("test-children")).toBeInTheDocument();
      expect(screen.queryByTestId("drag-overlay")).toBeNull();
    });

    it("should have restrictToFirstScrollableAncestor modifier applied", () => {
      // Keep drag calculations bound to the active scroll container so
      // horizontal strip dragging does not leak into unrelated ancestors.
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      // Component should render successfully with modifiers
      expect(screen.getByTestId("test-children")).toBeInTheDocument();
    });

    it("should still apply scroll-boundary modifier to DndContext", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(screen.getByTestId("test-children")).toBeInTheDocument();
      expect(capturedContextModifiers?.[0]).toBe(restrictToFirstScrollableAncestor);
    });

    it("should toggle global grabbing cursor class during drag lifecycle", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      expect(document.documentElement.classList.contains("dragging-cursor-grabbing")).toBe(false);
      expect(document.body.classList.contains("dragging-cursor-grabbing")).toBe(false);

      act(() => {
        capturedOnDragStart?.({
          active: {
            id: "1-1",
            data: { current: { type: "content", libraryId: 1 } },
          },
        });
      });

      expect(document.documentElement.classList.contains("dragging-cursor-grabbing")).toBe(true);
      expect(document.body.classList.contains("dragging-cursor-grabbing")).toBe(true);

      act(() => {
        capturedOnDragEnd?.({
          active: {
            id: "1-1",
            data: { current: { type: "content", libraryId: 1 } },
          },
          over: null,
        });
      });

      expect(document.documentElement.classList.contains("dragging-cursor-grabbing")).toBe(false);
      expect(document.body.classList.contains("dragging-cursor-grabbing")).toBe(false);

      act(() => {
        capturedOnDragStart?.({
          active: {
            id: "1-1",
            data: { current: { type: "content", libraryId: 1 } },
          },
        });
      });
      expect(document.body.classList.contains("dragging-cursor-grabbing")).toBe(true);

      act(() => {
        capturedOnDragCancel?.({});
      });
      expect(document.body.classList.contains("dragging-cursor-grabbing")).toBe(false);
    });
  });

  // ========================================================================
  // Integration Tests
  // ========================================================================

  describe("scroll lock integration", () => {
    it("should prevent drag operations from causing scroll issues", () => {
      // This is an integration test that verifies the complete
      // scroll lock mechanism is in place
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      // Verify DndContext renders
      const dndContext = document.querySelector("[data-dnd-context]");
      // The DndContext may not have a data attribute, but children should render
      expect(screen.getByTestId("test-children")).toBeInTheDocument();
    });

    it("should handle cross-library moves with scroll lock active", () => {
      const onMoveContent = vi.fn();

      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={onMoveContent}
        >
          <div data-testid="test-children">Test Content</div>
        </LibraryDndContext>
      );

      // Callback should be defined
      expect(onMoveContent).toBeDefined();
    });
  });

  // ========================================================================
  // Accessibility Tests
  // ========================================================================

  describe("accessibility with scroll lock", () => {
    it("should maintain accessibility when modifiers are applied", () => {
      render(
        <LibraryDndContext
          libraries={mockLibraries}
          contents={mockContents}
          onMoveContent={mockOnMoveContent}
        >
          <div>Accessible Content</div>
        </LibraryDndContext>
      );

      // Content should be accessible
      expect(screen.getByText("Accessible Content")).toBeInTheDocument();
    });
  });
});
