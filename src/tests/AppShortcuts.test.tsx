/**
 * Smoke tests for AppShortcuts.
 *
 * AppShortcuts is a headless side-effect component that wires the global
 * keyboard handling hooks (useEscKeyInterceptor, useGlobalAppShortcuts)
 * with the orchestrator's state. These tests cover the prop-passing
 * surface and rendering behaviour; the heavy lifting is covered by the
 * dedicated tests for each underlying hook.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render } from "./testUtils";
import { AppShortcuts } from "../AppShortcuts";
import type { Content } from "../types";

const mockUseEscKeyInterceptor = vi.fn();
const mockUseGlobalAppShortcuts = vi.fn();

vi.mock("../hooks/useEscKeyInterceptor", () => ({
  useEscKeyInterceptor: (...args: unknown[]) => mockUseEscKeyInterceptor(...args),
}));

vi.mock("../hooks/useGlobalAppShortcuts", () => ({
  useGlobalAppShortcuts: (options: Record<string, unknown>) => mockUseGlobalAppShortcuts(options),
}));

const baseProps = {
  isLicenseManagerOpen: false,
  openCreateLibraryModal: vi.fn(),
  openCreateContentModal: vi.fn(),
  closeLicenseManager: vi.fn(),
  isSearchActive: false,
  sortedSearchResults: [] as Content[],
  currentLibraryContentIds: [] as number[],
  onMoveLibraryLeft: vi.fn(),
  onMoveLibraryRight: vi.fn(),
};

describe("AppShortcuts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing (headless side-effect component)", () => {
    const { container } = render(<AppShortcuts {...baseProps} />);
    expect(container.firstChild).toBeNull();
  });

  it("registers both keyboard hooks exactly once", () => {
    render(<AppShortcuts {...baseProps} />);
    expect(mockUseEscKeyInterceptor).toHaveBeenCalledTimes(1);
    expect(mockUseGlobalAppShortcuts).toHaveBeenCalledTimes(1);
  });

  it("forwards every prop to useGlobalAppShortcuts verbatim", () => {
    const props = {
      ...baseProps,
      isLicenseManagerOpen: true,
      isSearchActive: true,
      sortedSearchResults: [{ id: 1 } as Content],
      currentLibraryContentIds: [10, 20],
    };
    render(<AppShortcuts {...props} />);

    expect(mockUseGlobalAppShortcuts).toHaveBeenCalledWith(
      expect.objectContaining({
        isLicenseManagerOpen: true,
        isSearchActive: true,
        sortedSearchResults: [{ id: 1 }],
        currentLibraryContentIds: [10, 20],
        openCreateLibraryModal: props.openCreateLibraryModal,
        openCreateContentModal: props.openCreateContentModal,
        closeLicenseManager: props.closeLicenseManager,
        onMoveLibraryLeft: props.onMoveLibraryLeft,
        onMoveLibraryRight: props.onMoveLibraryRight,
      }),
    );
  });

  it("invokes the hooks on every render (no stale memoization)", () => {
    const { rerender } = render(<AppShortcuts {...baseProps} />);
    rerender(<AppShortcuts {...baseProps} />);
    expect(mockUseEscKeyInterceptor).toHaveBeenCalledTimes(2);
    expect(mockUseGlobalAppShortcuts).toHaveBeenCalledTimes(2);
  });
});
