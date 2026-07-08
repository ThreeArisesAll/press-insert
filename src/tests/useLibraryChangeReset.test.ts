/**
 * Tests for useLibraryChangeReset hook
 *
 * Verifies:
 * - Calls onLibraryChange when selectedLibraryId changes
 * - Does not call onLibraryChange on initial mount
 * - Does not call onLibraryChange when selectedLibraryId stays the same
 * - Calls onLibraryChange on subsequent library changes
 * - Handles null selectedLibraryId
 */

import { asLibraryId } from "../types";
import type { LibraryId } from "../types";
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useLibraryChangeReset } from "../hooks/useLibraryChangeReset";

describe("useLibraryChangeReset", () => {
  it("does not call onLibraryChange on initial mount", () => {
    const onLibraryChange = vi.fn();
    renderHook(() => useLibraryChangeReset(asLibraryId(1), onLibraryChange));

    expect(onLibraryChange).not.toHaveBeenCalled();
  });

  it("calls onLibraryChange when selectedLibraryId changes", () => {
    const onLibraryChange = vi.fn();

    const { rerender } = renderHook(({ libraryId }) => useLibraryChangeReset(libraryId, onLibraryChange), {
      initialProps: { libraryId: asLibraryId(1) },
    });

    rerender({ libraryId: asLibraryId(2) });
    expect(onLibraryChange).toHaveBeenCalledTimes(1);
  });

  it("does not call onLibraryChange when selectedLibraryId stays the same", () => {
    const onLibraryChange = vi.fn();

    const { rerender } = renderHook(({ libraryId }) => useLibraryChangeReset(libraryId, onLibraryChange), {
      initialProps: { libraryId: asLibraryId(1) },
    });

    rerender({ libraryId: asLibraryId(1) });
    expect(onLibraryChange).not.toHaveBeenCalled();
  });

  it("calls onLibraryChange on each subsequent library change", () => {
    const onLibraryChange = vi.fn();

    const { rerender } = renderHook(({ libraryId }) => useLibraryChangeReset(libraryId, onLibraryChange), {
      initialProps: { libraryId: asLibraryId(1) },
    });

    rerender({ libraryId: asLibraryId(2) });
    rerender({ libraryId: asLibraryId(3) });
    rerender({ libraryId: asLibraryId(1) });

    expect(onLibraryChange).toHaveBeenCalledTimes(3);
  });

  it("handles null selectedLibraryId", () => {
    const onLibraryChange = vi.fn();

    const { rerender } = renderHook(({ libraryId }) => useLibraryChangeReset(libraryId, onLibraryChange), {
      initialProps: { libraryId: null as LibraryId | null },
    });

    rerender({ libraryId: asLibraryId(1) });
    expect(onLibraryChange).toHaveBeenCalledTimes(1);
  });

  it("handles transition from library to null", () => {
    const onLibraryChange = vi.fn();

    const { rerender } = renderHook(({ libraryId }) => useLibraryChangeReset(libraryId, onLibraryChange), {
      initialProps: { libraryId: asLibraryId(1) as LibraryId | null },
    });

    rerender({ libraryId: null });
    expect(onLibraryChange).toHaveBeenCalledTimes(1);
  });

  it("does not call stale onLibraryChange after callback update", () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    const { rerender } = renderHook(({ libraryId, callback }) => useLibraryChangeReset(libraryId, callback), {
      initialProps: { libraryId: asLibraryId(1), callback: firstCallback },
    });

    rerender({ libraryId: asLibraryId(1), callback: secondCallback });
    // No library change, so neither should be called
    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).not.toHaveBeenCalled();

    // Now change library — should call the latest callback
    rerender({ libraryId: asLibraryId(2), callback: secondCallback });
    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });
});
