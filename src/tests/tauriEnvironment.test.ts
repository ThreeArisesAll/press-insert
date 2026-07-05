import { describe, expect, it } from "vitest";
import { checkTauriInternals } from "../utils/tauriEnvironment";

describe("tauriEnvironment utils", () => {
  describe("checkTauriInternals", () => {
    it("returns true when __TAURI_INTERNALS__ exists", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

      expect(checkTauriInternals()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });

    it("returns false when __TAURI_INTERNALS__ is absent", () => {
      const original = (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

      expect(checkTauriInternals()).toBe(false);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = original;
    });
  });
});
