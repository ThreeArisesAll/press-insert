import { describe, expect, it } from "vitest";
import { hasTauriEventBridge, isTauriEnvironment } from "../utils/tauriEnvironment";

describe("tauriEnvironment utils", () => {
  describe("isTauriEnvironment", () => {
    it("returns true when __TAURI_INTERNALS__ exists", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

      expect(isTauriEnvironment()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });

    it("returns false when __TAURI_INTERNALS__ is absent", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

      expect(isTauriEnvironment()).toBe(false);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });
  });

  describe("hasTauriEventBridge", () => {
    it("returns true when __TAURI_INTERNALS__ exists", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

      expect(hasTauriEventBridge()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });

    it("returns false when __TAURI_INTERNALS__ is absent", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

      expect(hasTauriEventBridge()).toBe(false);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });
  });
});
