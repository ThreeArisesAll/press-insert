import { describe, expect, it } from "vitest";
import { hasTauriEventBridge, isTauriEnvironment } from "../utils/tauriEnvironment";

describe("tauriEnvironment utils", () => {
  describe("isTauriEnvironment", () => {
    it("returns false when window is undefined", () => {
      const originalWindow = globalThis.window;
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      globalThis.window = undefined;

      expect(isTauriEnvironment()).toBe(false);

      globalThis.window = originalWindow;
    });

    it("returns true when __TAURI__ exists", () => {
      const originalTauri = (window as unknown as Record<string, unknown>).__TAURI__;
      (window as unknown as Record<string, unknown>).__TAURI__ = {};

      expect(isTauriEnvironment()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI__ = originalTauri;
    });

    it("returns true when __TAURI_INTERNALS__ exists", () => {
      const originalTauriInternals = (window as unknown as Record<string, unknown>)
        .__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

      expect(isTauriEnvironment()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = originalTauriInternals;
    });

    it("returns false when neither __TAURI__ nor __TAURI_INTERNALS__ exist", () => {
      const originalTauri = (window as unknown as Record<string, unknown>).__TAURI__;
      const originalTauriInternals = (window as unknown as Record<string, unknown>)
        .__TAURI_INTERNALS__;
      delete (window as unknown as Record<string, unknown>).__TAURI__;
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

      expect(isTauriEnvironment()).toBe(false);

      (window as unknown as Record<string, unknown>).__TAURI__ = originalTauri;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = originalTauriInternals;
    });
  });

  describe("hasTauriEventBridge", () => {
    it("returns false when window is undefined", () => {
      const originalWindow = globalThis.window;
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      globalThis.window = undefined;

      expect(hasTauriEventBridge()).toBe(false);

      globalThis.window = originalWindow;
    });

    it("returns true when __TAURI_INTERNALS__ exists", () => {
      const originalTauriInternals = (window as unknown as Record<string, unknown>)
        .__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

      expect(hasTauriEventBridge()).toBe(true);

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = originalTauriInternals;
    });

    it("returns false when only __TAURI__ exists", () => {
      const originalTauri = (window as unknown as Record<string, unknown>).__TAURI__;
      const originalTauriInternals = (window as unknown as Record<string, unknown>)
        .__TAURI_INTERNALS__;
      (window as unknown as Record<string, unknown>).__TAURI__ = {};
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

      expect(hasTauriEventBridge()).toBe(false);

      (window as unknown as Record<string, unknown>).__TAURI__ = originalTauri;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = originalTauriInternals;
    });
  });
});
