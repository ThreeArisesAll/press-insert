/**
 * Vitest setup file
 * Configures the testing environment with custom matchers and global utilities
 */

import { expect, afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";

// Extend Vitest's expect with jest-dom matchers
expect.extend(matchers);

// Cleanup after each test
afterEach(() => {
  cleanup();
});

// Mock Tauri API globally
globalThis.mockInvoke = vi.fn();

// Mock window.__TAURI__ for tests that check Tauri availability
Object.defineProperty(window, "__TAURI__", {
  value: {
    core: {
      invoke: () => Promise.resolve(),
    },
  },
  writable: true,
  configurable: true,
});
