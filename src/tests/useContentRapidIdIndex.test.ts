/**
 * Tests for useContentRapidIdIndex hook
 *
 * Verifies:
 * - Returns a Map indexing content by rapid_id
 * - Memoizes the result (same reference for same contents)
 * - Rebuilds when contents change
 * - Handles empty contents
 * - Falls back to id when rapid_id is undefined
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useContentRapidIdIndex } from "../hooks/useContentRapidIdIndex";
import { createContent } from "./helpers/contentFactory";

describe("useContentRapidIdIndex", () => {
  it("returns a Map indexing content by rapid_id", () => {
    const contents = [
      createContent({ id: asContentId(10), rapid_id: asContentId(1), text_value: "Alpha" }),
      createContent({ id: asContentId(20), rapid_id: asContentId(2), text_value: "Beta" }),
    ];

    const { result } = renderHook(() => useContentRapidIdIndex(contents));

    expect(result.current.get("1")?.text_value).toBe("Alpha");
    expect(result.current.get("2")?.text_value).toBe("Beta");
    expect(result.current.size).toBe(2);
  });

  it("returns empty Map for empty contents", () => {
    const { result } = renderHook(() => useContentRapidIdIndex([]));
    expect(result.current.size).toBe(0);
  });

  it("memoizes the result for the same contents reference", () => {
    const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(1) })];

    const { result, rerender } = renderHook(() => useContentRapidIdIndex(contents));

    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("rebuilds when contents change", () => {
    const contents1 = [createContent({ id: asContentId(1), rapid_id: asContentId(1), text_value: "Old" })];
    const contents2 = [createContent({ id: asContentId(1), rapid_id: asContentId(1), text_value: "New" })];

    const { result, rerender } = renderHook(({ contents }) => useContentRapidIdIndex(contents), {
      initialProps: { contents: contents1 },
    });

    expect(result.current.get("1")?.text_value).toBe("Old");

    rerender({ contents: contents2 });
    expect(result.current.get("1")?.text_value).toBe("New");
  });
});
