import "@testing-library/jest-dom";
import { vi, afterEach } from "vitest";
import "./mocks/server";

// 模拟环境变量
Object.defineProperty(import.meta, "env", {
  value: {
    VITE_SUPABASE_URL: "https://tsuqudqwgkuevsvngtav.supabase.co",
    VITE_SUPABASE_ANON_KEY: "test-anon-key",
    MODE: "test",
  },
  writable: true,
});

// 模拟 localStorage
const localStorageMock = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
};
Object.defineProperty(window, "localStorage", {
  value: localStorageMock,
});

// 模拟 crypto.randomUUID
Object.defineProperty(global, "crypto", {
  value: {
    randomUUID: () => "test-uuid-" + Math.random().toString(36).substr(2, 9),
  },
});

// 模拟 navigator.clipboard
Object.defineProperty(navigator, "clipboard", {
  value: {
    writeText: vi.fn().mockResolvedValue(undefined),
  },
});

// 统一 AbortController / AbortSignal 构造器，避免 React Router + undici 在 jsdom 下出现实例不匹配
Object.defineProperty(window, "AbortController", {
  value: globalThis.AbortController,
  configurable: true,
});
Object.defineProperty(window, "AbortSignal", {
  value: globalThis.AbortSignal,
  configurable: true,
});

// 清理函数，在每个测试后运行
afterEach(() => {
  vi.clearAllMocks();
  localStorageMock.getItem.mockClear();
  localStorageMock.setItem.mockClear();
  localStorageMock.removeItem.mockClear();
  localStorageMock.clear.mockClear();
  window.history.replaceState({}, "", "/");
});
