/**
 * Store performance benchmark tests.
 *
 * These tests measure the time taken by critical store operations
 * at different data scales and assert they stay within acceptable
 * bounds.  They are NOT meant to be precise micro-benchmarks —
 * they catch gross regressions (e.g. O(n²) where O(n) is expected).
 *
 * Run:  npx vitest run src/tests/store.performance.test.ts
 */
import { describe, it, expect, beforeEach } from "vitest";
import { useAppStore, buildAppLibraryViewData } from "../store/useAppStore";
import type { Library, Content } from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeLibraries(count: number): Library[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    name: `Library ${i}`,
    library_type: i === 0 ? "clipboard" : "custom",
    position: i,
    created_at: Date.now(),
    updated_at: Date.now(),
  }));
}

function makeContents(count: number, libraryId: number): Content[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    library_id: libraryId,
    content_type: "text" as const,
    text_value: `Body text for content ${i}`.repeat(5),
    image_path: null,
    is_starred: false,
    position: i,
    created_at: Date.now(),
    updated_at: Date.now(),
  }));
}

/** Measure wall-clock time of a synchronous operation in ms. */
function measureMs(fn: () => void): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

/** Run `fn` N times and return p95. */
function p95Ms(fn: () => void, iterations: number): number {
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    samples.push(measureMs(fn));
  }
  samples.sort((a, b) => a - b);
  const idx = Math.floor(samples.length * 0.95);
  return samples[Math.min(idx, samples.length - 1)];
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Store performance benchmarks", () => {
  beforeEach(() => {
    useAppStore.setState({
      libraries: [],
      contents: [],
      selectedLibraryId: null,
      selectedContentId: null,
    });
  });

  describe("setContents", () => {
    it("100 items: p95 < 5ms", () => {
      const contents = makeContents(100, 0);
      useAppStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useAppStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(5);
    });

    it("500 items: p95 < 10ms", () => {
      const contents = makeContents(500, 0);
      useAppStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useAppStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(10);
    });

    it("1000 items: p95 < 15ms", () => {
      const contents = makeContents(1000, 0);
      useAppStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useAppStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(15);
    });
  });

  describe("createLibrary", () => {
    it("single create at 100 libraries: p95 < 2ms", () => {
      const libs = makeLibraries(100);
      for (const lib of libs) {
        useAppStore.getState().createLibrary(lib);
      }

      const newLib = makeLibraries(1)[0];
      newLib.id = 100;

      const ms = p95Ms(() => {
        useAppStore.getState().createLibrary(newLib);
      }, 20);

      expect(ms).toBeLessThan(2);
    });
  });

  describe("selector performance", () => {
    it("reading contents by library at 1000 items: p95 < 2ms", () => {
      const lib0 = makeLibraries(1)[0];
      useAppStore.getState().createLibrary(lib0);
      useAppStore.getState().setContents(makeContents(1000, lib0.id));

      const ms = p95Ms(() => {
        const state = useAppStore.getState();
        state.contents.filter((c) => c.library_id === lib0.id);
      }, 20);

      expect(ms).toBeLessThan(2);
    });

    it("reading contentCountByLibrary at 1000 items: p95 < 1ms", () => {
      const lib0 = makeLibraries(1)[0];
      useAppStore.getState().createLibrary(lib0);
      useAppStore.getState().setContents(makeContents(1000, lib0.id));

      const ms = p95Ms(() => {
        buildAppLibraryViewData(
          useAppStore.getState().libraries,
          useAppStore.getState().contents,
          useAppStore.getState().selectedLibraryId
        ).contentCountByLibrary;
      }, 20);

      expect(ms).toBeLessThan(1);
    });
  });

  describe("batch state update", () => {
    it("setContents + setSelectedLibraryId in one setState: p95 < 10ms at 1000 items", () => {
      const lib0 = makeLibraries(1)[0];
      const contents = makeContents(1000, lib0.id);

      const ms = p95Ms(() => {
        useAppStore.setState({
          libraries: [lib0],
          contents,
          selectedLibraryId: lib0.id,
        });
      }, 20);

      expect(ms).toBeLessThan(10);
    });
  });
});
