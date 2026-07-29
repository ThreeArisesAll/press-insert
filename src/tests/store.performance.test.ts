/**
 * Store performance benchmark tests.
 *
 * This benchmark is intentionally excluded from the regular unit-test suite.
 * It exercises PressInsert's library projection at different data scales and
 * catches gross complexity regressions without imposing host-specific
 * millisecond thresholds on correctness checks.
 *
 * Run: npm run test:performance
 */
import { describe, it, expect } from "vitest";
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

describe("Library projection performance", () => {
  it("keeps 10x content growth within a generous linear-scale envelope", () => {
    const libraries = makeLibraries(20);
    const selectedLibraryId = libraries[0].id;
    const smallContents = makeContents(1_000, selectedLibraryId);
    const largeContents = makeContents(10_000, selectedLibraryId);

    for (let i = 0; i < 5; i++) {
      buildAppLibraryViewData(libraries, smallContents, selectedLibraryId);
      buildAppLibraryViewData(libraries, largeContents, selectedLibraryId);
    }

    const smallP95 = p95Ms(() => {
      buildAppLibraryViewData(libraries, smallContents, selectedLibraryId);
    }, 20);
    const largeP95 = p95Ms(() => {
      buildAppLibraryViewData(libraries, largeContents, selectedLibraryId);
    }, 20);

    expect(largeP95).toBeLessThan(smallP95 * 20 + 5);
  });
});
