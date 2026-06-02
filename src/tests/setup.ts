/**
 * Vitest setup file
 * Configures the testing environment with custom matchers and global utilities
 */

import { expect, afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";

expect.extend(matchers);

afterEach(() => {
  cleanup();
});

if (typeof window !== "undefined" && !window.localStorage) {
  const store: Record<string, string> = {};
  const localStorageMock = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = String(value);
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      Object.keys(store).forEach((k) => delete store[k]);
    },
    get length() {
      return Object.keys(store).length;
    },
    key: (index: number) => Object.keys(store)[index] ?? null,
  };
  Object.defineProperty(window, "localStorage", { value: localStorageMock, configurable: true });
}

globalThis.mockInvoke = vi.fn();

// Mock window.__TAURI__ for tests that check Tauri availability
Object.defineProperty(window, "__TAURI__", {
  value: { core: { invoke: () => Promise.resolve() } },
  writable: true,
  configurable: true,
});
