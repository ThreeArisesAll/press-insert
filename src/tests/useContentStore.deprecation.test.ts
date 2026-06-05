/**
 * Tests for the @deprecated `useContentStore` / `useLibraryStore`
 * compatibility wrappers.
 *
 * Phase 1 of task 3 (`docs/refactor/2026-06-05-tech-debt-todos.md`): the
 * legacy facades are still functional but should emit a one-time dev-mode
 * warning whenever the override `setState` path is hit, so the migration
 * sweep (Phase 2) is observable in the console.
 *
 * These tests assert:
 * - Both wrapper `setState` calls fire a `console.warn` with a
 *   `[deprecation] useContentStore` / `useLibraryStore` prefix
 * - The warning fires at most once per `(store, method)` pair per session
 * - The wrapper still functions (the writes are forwarded to the underlying
 *   `useAppStore` / `useContentUiStore` so existing behavior is preserved)
 * - The export identifier carries a `@deprecated` JSDoc for editor tooling
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useAppStore } from "../store/useAppStore";
import { useContentUiStore } from "../store/useContentStore";
import type { Content, Library } from "../types";

function makeContent(overrides: Partial<Content> = {}): Content {
  return {
    id: overrides.id ?? 1,
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? "text",
    image_path: null,
    video_path: null,
    audio_path: null,
    note_text: null,
    tags: [],
    is_starred: false,
    position: 0,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

function makeLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: overrides.id ?? 1,
    name: overrides.name ?? "Library",
    sort_mode: "manual",
    sort_direction: "asc",
    created_at: 1,
    updated_at: 1,
    ...overrides,
  } as Library;
}

describe("useContentStore / useLibraryStore deprecation (task 3 phase 1)", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    useAppStore.setState({ contents: [], selectedContentId: null, libraries: [], selectedLibraryId: null });
    useContentUiStore.getState().clearLastAddedContentId();
    useContentUiStore.getState().clearMoveState();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("emits a [deprecation] warning when useContentStore.setState is called", async () => {
    const { useContentStore } = await import("../store/useContentStore");
    useContentStore.setState({ contents: [makeContent({ id: 7 })] });

    const deprecationCalls = warnSpy.mock.calls.filter(
      (args) => typeof args[0] === "string" && args[0].includes("[deprecation] useContentStore"),
    );
    expect(deprecationCalls.length).toBeGreaterThanOrEqual(1);
    expect(deprecationCalls[0][0]).toContain("useContentDataStore");
  });

  it("emits a [deprecation] warning when useLibraryStore.setState is called", async () => {
    const { useLibraryStore } = await import("../store/useContentStore");
    useLibraryStore.setState({ libraries: [makeLibrary({ id: 3 })], selectedLibraryId: 3 });

    const deprecationCalls = warnSpy.mock.calls.filter(
      (args) => typeof args[0] === "string" && args[0].includes("[deprecation] useLibraryStore"),
    );
    expect(deprecationCalls.length).toBeGreaterThanOrEqual(1);
  });

  it("deduplicates the warning: repeated setState calls only warn once per (store, method) per module instance", async () => {
    // Import a fresh module instance so the `warnedCompatStores` Set is empty,
    // then exercise the wrapper 3 times in a row. The Set should suppress
    // calls 2 and 3, so exactly one warning lands.
    vi.resetModules();
    const { useContentStore } = await import("../store/useContentStore");
    useContentStore.setState({ contents: [makeContent({ id: 1 })] });
    useContentStore.setState({ contents: [makeContent({ id: 2 })] });
    useContentStore.setState({ contents: [makeContent({ id: 3 })] });

    // Filter to the `useContentStore:setState` key specifically (other tests
    // in the same describe may have fired `useLibraryStore:setState` etc.).
    const deprecationCalls = warnSpy.mock.calls.filter(
      (args) => typeof args[0] === "string" && args[0].includes("[deprecation]") && args[0].includes("useContentStore"),
    );
    // After the fresh module import, exactly one `useContentStore` warning
    // should have been emitted across the three setState calls.
    expect(deprecationCalls.length).toBe(1);
  });

  it("still forwards writes to the underlying useAppStore (no behavior change in phase 1)", async () => {
    vi.resetModules();
    const { useContentStore } = await import("../store/useContentStore");
    const { useAppStore: freshAppStore } = await import("../store/useAppStore");
    const target = [makeContent({ id: 42, text_value: "via wrapper" })];
    useContentStore.setState({ contents: target });

    expect(freshAppStore.getState().contents).toEqual(target);
    expect(freshAppStore.getState().contents[0].id).toBe(42);
  });

  it("still forwards library writes to the underlying useAppStore", async () => {
    vi.resetModules();
    const { useLibraryStore } = await import("../store/useContentStore");
    const { useAppStore: freshAppStore } = await import("../store/useAppStore");
    const libs = [makeLibrary({ id: 1 }), makeLibrary({ id: 2 })];
    useLibraryStore.setState({ libraries: libs, selectedLibraryId: 2 });

    expect(freshAppStore.getState().libraries).toEqual(libs);
    expect(freshAppStore.getState().selectedLibraryId).toBe(2);
  });

  it("the export identifier carries the @deprecated JSDoc tag for editor tooling", () => {
    // Static check: a consumer that hovers over the import in their editor
    // should see the deprecation hint. Vitest can't read editor tooltips, but
    // it can assert the source has the `@deprecated` JSDoc on the export.
    const source = readFileSync(resolve(__dirname, "../store/useContentStore.ts"), "utf8");
    expect(source).toMatch(/@deprecated[\s\S]*?export const useContentStore\b/);
    expect(source).toMatch(/@deprecated[\s\S]*?export const useLibraryStore\b/);
  });
});
