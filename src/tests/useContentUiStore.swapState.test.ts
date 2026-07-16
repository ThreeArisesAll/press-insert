/**
 * Unit tests for useContentUiStore swap state management
 *
 * Tests cover the shared swap state that bridges ContentList swap mode
 * with LibraryManagementBar cross-library move:
 * - sharedSwapContentIds: content IDs selected as swap source
 * - sharedSwapSourceLibraryId: source library ID (disables that library as target)
 *
 * This state is the integration point between ContentList's swap mode
 * and LibraryManagementBar's cross-library move feature.
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach } from "vitest";
import { act } from "./testUtils";
import { useContentUiStore } from "../store/useContentStore";

describe("useContentUiStore swap state", () => {
  beforeEach(() => {
    // Reset to default state
    act(() => {
      useContentUiStore.getState().clearSharedSwapContentIds();
      useContentUiStore.getState().clearTransferState();
    });
  });

  describe("initial state", () => {
    it("starts with empty swap content IDs", () => {
      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([]);
      expect(state.sharedSwapSourceLibraryId).toBeNull();
    });
  });

  describe("setSharedSwapContentIds", () => {
    it("sets shared swap content IDs with a source library ID", () => {
      act(() => {
        useContentUiStore
          .getState()
          .setSharedSwapContentIds([asContentId(1), asContentId(2), asContentId(3)], asLibraryId(5));
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([1, 2, 3]);
      expect(state.sharedSwapSourceLibraryId).toBe(5);
    });

    it("sets shared swap content IDs with null source library ID for cross-library selections", () => {
      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        useContentUiStore.getState().setSharedSwapContentIds([1, 2], null);
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([1, 2]);
      expect(state.sharedSwapSourceLibraryId).toBeNull();
    });

    it("overwrites previously set swap content IDs", () => {
      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(3));
      });

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(4), asContentId(5)], asLibraryId(6));
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([4, 5]);
      expect(state.sharedSwapSourceLibraryId).toBe(6);
    });

    it("accepts empty array to clear swap content IDs while retain source library", () => {
      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        useContentUiStore.getState().setSharedSwapContentIds([], 3);
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([]);
      expect(state.sharedSwapSourceLibraryId).toBe(3);
    });
  });

  describe("clearSharedSwapContentIds", () => {
    it("resets both swap content IDs and source library ID to defaults", () => {
      act(() => {
        useContentUiStore
          .getState()
          .setSharedSwapContentIds([asContentId(1), asContentId(2), asContentId(3)], asLibraryId(5));
      });

      act(() => {
        useContentUiStore.getState().clearSharedSwapContentIds();
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([]);
      expect(state.sharedSwapSourceLibraryId).toBeNull();
    });

    it("is idempotent when called on already-clean state", () => {
      act(() => {
        useContentUiStore.getState().clearSharedSwapContentIds();
      });

      const state = useContentUiStore.getState();
      expect(state.sharedSwapContentIds).toEqual([]);
      expect(state.sharedSwapSourceLibraryId).toBeNull();
    });
  });

  describe("selector subscription", () => {
    it("notifies subscribers when sharedSwapContentIds changes", () => {
      let capturedIds: number[] | undefined;
      const unsubscribe = useContentUiStore.subscribe((state) => {
        capturedIds = state.sharedSwapContentIds;
      });

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(42)], asLibraryId(1));
      });

      expect(capturedIds).toEqual([42]);
      unsubscribe();
    });

    it("notifies subscribers when sharedSwapSourceLibraryId changes", () => {
      let capturedLibraryId: number | null | undefined;
      const unsubscribe = useContentUiStore.subscribe((state) => {
        capturedLibraryId = state.sharedSwapSourceLibraryId;
      });

      act(() => {
        useContentUiStore.getState().setSharedSwapContentIds([asContentId(1)], asLibraryId(99));
      });

      expect(capturedLibraryId).toBe(99);
      unsubscribe();
    });
  });
});
