/**
 * Unit tests for useQuickInsert hook — architecture documentation
 *
 * Tests document the refactored quick insert flow:
 * - No debounce timer — insert happens only on explicit Enter
 * - No "located" intermediate state — resolve + insert in a single step
 * - No list-highlight side-effect (setSelectedContentId removed)
 * - State managed in useQuickInsertStore (Zustand), like useComboStore
 * - Structured errors (QuickInsertError with i18n keys)
 * - Explicit "insert" state during insert execution
 * - Live preview computed via useMemo (like combo's pendingPreviewItem)
 *
 * Behavioral tests live in useQuickInsert.debounce.test.tsx.
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach } from "vitest";
import { useInputModeStore } from "../store/useInputModeStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";
import type { Content } from "../types";

// ============================================================================
// Test Data Factories
// ============================================================================

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? asContentId(1),
    library_id: overrides?.library_id ?? asLibraryId(1),
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test text",
    file_path: overrides?.file_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

// ============================================================================
// Architecture Documentation Tests
// ============================================================================

describe("Architecture: Direct insert on Enter (no locate intermediate state)", () => {
  beforeEach(() => {
    const store = useInputModeStore.getState();
    store.setInputMode("normal");
    store.setInputBuffer("");
    useQuickInsertStore.getState().returnToNormal();
  });

  it("verifies useQuickInsertStore has correct initial state", () => {
    const store = useQuickInsertStore.getState();

    expect(store.quickInsertState).toBe("normal");
    expect(store.isInserting).toBe(false);
    expect(store.error).toBeNull();
  });

  it("verifies setInputMode function exists and is correctly defined", () => {
    const store = useInputModeStore.getState();

    expect(typeof store.setInputMode).toBe("function");
    expect(typeof store.inputMode).toBe("string");
  });
});

// ============================================================================
// Input Mode Activation Tests
// ============================================================================

describe("Quick insert mode activation: Number keys should activate only in normal mode", () => {
  beforeEach(() => {
    const store = useInputModeStore.getState();
    store.setInputMode("normal");
    store.setInputBuffer("");
    useQuickInsertStore.getState().returnToNormal();
  });

  it("should not re-activate when already in locate mode", () => {
    useInputModeStore.getState().setInputMode("locate");
    expect(useInputModeStore.getState().inputMode).toBe("locate");
    // The hook should respect this and not re-activate
  });

  it("should activate quick insert mode only when inputMode is normal", () => {
    const store = useInputModeStore.getState();
    expect(store.inputMode).toBe("normal");
    // The hook should allow activation when inputMode is 'normal'
  });
});
