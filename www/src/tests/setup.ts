import "@testing-library/jest-dom";
import { vi, afterEach } from "vitest";
import "./mocks/server";

// Mock environment variables
Object.defineProperty(import.meta, "env", {
  value: {
    VITE_SUPABASE_URL: "https://test-project.supabase.co",
    VITE_SUPABASE_ANON_KEY: "test-anon-key",
    MODE: "test",
  },
  writable: true,
});

// Mock localStorage
const localStorageMock = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
Object.defineProperty(window, "localStorage", { value: localStorageMock });

// Mock crypto.randomUUID
Object.defineProperty(global, "crypto", {
  value: { randomUUID: () => "test-uuid-" + Math.random().toString(36).substr(2, 9) },
});

// Mock navigator.clipboard
Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) } });

// Unify AbortController / AbortSignal constructors to avoid React Router + undici instance mismatch in jsdom
Object.defineProperty(window, "AbortController", { value: globalThis.AbortController, configurable: true });
Object.defineProperty(window, "AbortSignal", { value: globalThis.AbortSignal, configurable: true });

// Cleanup function run after each test
afterEach(() => {
  vi.clearAllMocks();
  localStorageMock.getItem.mockClear();
  localStorageMock.setItem.mockClear();
  localStorageMock.removeItem.mockClear();
  localStorageMock.clear.mockClear();
  window.history.replaceState({}, "", "/");
});
