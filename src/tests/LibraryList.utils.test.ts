/**
 * Unit tests for LibraryList utility functions
 */

import { describe, expect, it } from "vitest";
import {
  parseLibraryOverId,
  isValidLibraryId,
  createEmptyContentDragRuntime,
  createEmptyLibraryDragRuntime,
  shouldUpdateDropLine,
  computeEdgeMaskStyle,
  computeEdgeFadesVisibility,
  filterVisibleLibraries,
} from "../components/LibraryList/libraryListDragUtils";

describe("parseLibraryOverId", () => {
  const mockLibraries = [
    { id: "1", name: "Library 1", contentCount: 5 },
    { id: "2", name: "Library 2", contentCount: 10 },
    { id: "3", name: "Library 3", contentCount: 3 },
  ];

  it("returns null for null input", () => {
    expect(parseLibraryOverId(null, mockLibraries)).toBeNull();
  });

  it("parses library-{id} format", () => {
    expect(parseLibraryOverId("library-1", mockLibraries)).toBe(1);
    expect(parseLibraryOverId("library-2", mockLibraries)).toBe(2);
    expect(parseLibraryOverId("library-99", mockLibraries)).toBeNull();
  });

  it("returns null for non-existent library", () => {
    expect(parseLibraryOverId("library-99", mockLibraries)).toBeNull();
  });
});

describe("isValidLibraryId", () => {
  it("returns true for valid library ID", () => {
    expect(isValidLibraryId("1")).toBe(true);
    expect(isValidLibraryId("123")).toBe(true);
  });

  it("returns false for null or empty", () => {
    expect(isValidLibraryId(null)).toBe(false);
    expect(isValidLibraryId("")).toBe(false);
  });

  it("returns false for non-integer strings", () => {
    expect(isValidLibraryId("abc")).toBe(false);
    expect(isValidLibraryId("1.5")).toBe(false);
  });
});

describe("createEmptyContentDragRuntime", () => {
  it("creates empty runtime state", () => {
    const runtime = createEmptyContentDragRuntime();
    expect(runtime.sourceLibraryId).toBeNull();
    expect(runtime.pointerClientX).toBeNull();
    expect(runtime.pointerClientY).toBeNull();
  });
});

describe("createEmptyLibraryDragRuntime", () => {
  it("creates empty runtime state", () => {
    const runtime = createEmptyLibraryDragRuntime();
    expect(runtime.activeLibraryId).toBeNull();
    expect(runtime.dragCenterX).toBeNull();
    expect(runtime.pointerClientX).toBeNull();
    expect(runtime.pointerToCenterOffsetX).toBeNull();
  });
});

describe("shouldUpdateDropLine", () => {
  it("returns true when previous is not visible", () => {
    expect(shouldUpdateDropLine({ visible: false, left: 0 }, 100)).toBe(true);
  });

  it("returns true when position changed significantly", () => {
    expect(shouldUpdateDropLine({ visible: true, left: 100 }, 150)).toBe(true);
  });

  it("returns false when position changed minimally", () => {
    expect(shouldUpdateDropLine({ visible: true, left: 100 }, 100.2)).toBe(false);
  });
});

describe("computeEdgeMaskStyle", () => {
  it("returns undefined when no fades are needed", () => {
    expect(computeEdgeMaskStyle(false, false)).toBeUndefined();
  });

  it("returns left fade style", () => {
    const style = computeEdgeMaskStyle(true, false);
    expect(style).toBeDefined();
    expect(style?.WebkitMaskImage).toContain("linear-gradient");
  });

  it("returns right fade style", () => {
    const style = computeEdgeMaskStyle(false, true);
    expect(style).toBeDefined();
    expect(style?.WebkitMaskImage).toContain("linear-gradient");
  });

  it("returns both fades style", () => {
    const style = computeEdgeMaskStyle(true, true);
    expect(style).toBeDefined();
    expect(style?.WebkitMaskImage).toContain("linear-gradient");
  });
});

describe("computeEdgeFadesVisibility", () => {
  it("returns no fades when no overflow", () => {
    const result = computeEdgeFadesVisibility(0, 500, 500);
    expect(result.showLeftEdgeFade).toBe(false);
    expect(result.showRightEdgeFade).toBe(false);
  });

  it("shows right fade when scrolled left", () => {
    const result = computeEdgeFadesVisibility(100, 1000, 500);
    expect(result.showLeftEdgeFade).toBe(true);
    expect(result.showRightEdgeFade).toBe(true);
  });

  it("shows only left when at end", () => {
    const result = computeEdgeFadesVisibility(499, 1000, 500);
    expect(result.showLeftEdgeFade).toBe(true);
    expect(result.showRightEdgeFade).toBe(false);
  });
});

describe("filterVisibleLibraries", () => {
  const mockLibraries = [
    { id: "1", name: "JavaScript", contentCount: 5 },
    { id: "2", name: "TypeScript", contentCount: 10 },
    { id: "3", name: "React", contentCount: 3 },
    { id: "4", name: "Vue.js", contentCount: 7 },
  ];

  it("returns all libraries when query is empty", () => {
    const result = filterVisibleLibraries(mockLibraries, "");
    expect(result).toHaveLength(4);
  });

  it("filters libraries by name (case insensitive)", () => {
    const result = filterVisibleLibraries(mockLibraries, "script");
    expect(result).toHaveLength(2);
    expect(result[0].name).toBe("JavaScript");
    expect(result[1].name).toBe("TypeScript");
  });

  it("filters libraries by partial match", () => {
    const result = filterVisibleLibraries(mockLibraries, "vue");
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Vue.js");
  });

  it("returns empty array when no match", () => {
    const result = filterVisibleLibraries(mockLibraries, "python");
    expect(result).toHaveLength(0);
  });

  it("trims whitespace from query", () => {
    const result = filterVisibleLibraries(mockLibraries, "  react  ");
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("React");
  });
});
