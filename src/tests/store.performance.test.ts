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
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { buildAppLibraryViewData } from "../store/libraryViewData";
import { createContent, createLibrary } from "./helpers/contentFactory";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeLibraries(count: number) {
  return Array.from({ length: count }, (_, i) =>
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    createLibrary({ id: i, name: `Library ${i}`, library_type: i === 0 ? "clipboard" : "custom", position: i }),
  );
}

function makeContents(count: number, libraryId: number) {
  return Array.from({ length: count }, (_, i) =>
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    createContent({ id: i, library_id: libraryId, text_value: `Body text for content ${i}`.repeat(5), position: i }),
  );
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
    useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
    useContentDataStore.setState({ contents: [], selectedContentId: null });
  });

  describe("setContents", () => {
    it("100 items: p95 < 5ms", () => {
      const contents = makeContents(100, 0);
      useLibraryStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useContentDataStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(5);
    });

    it("500 items: p95 < 10ms", () => {
      const contents = makeContents(500, 0);
      useLibraryStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useContentDataStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(10);
    });

    it("1000 items: p95 < 15ms", () => {
      const contents = makeContents(1000, 0);
      useLibraryStore.getState().createLibrary(makeLibraries(1)[0]);

      const ms = p95Ms(() => {
        useContentDataStore.getState().setContents(contents);
      }, 20);

      expect(ms).toBeLessThan(15);
    });
  });

  describe("createLibrary", () => {
    it("single create at 100 libraries: p95 < 2ms", () => {
      const libs = makeLibraries(100);
      for (const lib of libs) {
        useLibraryStore.getState().createLibrary(lib);
      }

      const newLib = makeLibraries(1)[0];
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      newLib.id = 100;

      const ms = p95Ms(() => {
        useLibraryStore.getState().createLibrary(newLib);
      }, 20);

      expect(ms).toBeLessThan(2);
    });
  });

  describe("selector performance", () => {
    it("reading contents by library at 1000 items: p95 < 5ms", () => {
      const lib0 = makeLibraries(1)[0];
      useLibraryStore.getState().createLibrary(lib0);
      useContentDataStore.getState().setContents(makeContents(1000, lib0.id));

      const ms = p95Ms(() => {
        const contents = useContentDataStore.getState().contents;
        contents.filter((c) => c.library_id === lib0.id);
      }, 20);

      expect(ms).toBeLessThan(5);
    });

    it("reading contentCountByLibrary at 1000 items: p95 < 5ms", () => {
      const lib0 = makeLibraries(1)[0];
      useLibraryStore.getState().createLibrary(lib0);
      useContentDataStore.getState().setContents(makeContents(1000, lib0.id));

      const ms = p95Ms(() => {
        buildAppLibraryViewData(
          useLibraryStore.getState().libraries,
          useContentDataStore.getState().contents,
          useLibraryStore.getState().selectedLibraryId,
        ).contentCountByLibrary;
      }, 20);

      expect(ms).toBeLessThan(5);
    });
  });

  describe("batch state update", () => {
    it("setContents + setSelectedLibraryId in one setState: p95 < 10ms at 1000 items", () => {
      const lib0 = makeLibraries(1)[0];
      const contents = makeContents(1000, lib0.id);

      const ms = p95Ms(() => {
        useLibraryStore.setState({ libraries: [lib0], selectedLibraryId: lib0.id });
        useContentDataStore.setState({ contents });
      }, 20);

      expect(ms).toBeLessThan(10);
    });
  });
});
