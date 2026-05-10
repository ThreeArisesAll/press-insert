import { beforeEach, describe, expect, it, vi } from "vitest";

const mockOpenShell = vi.fn<(url: string) => Promise<void>>();
const mockIsTauriEnvironment = vi.fn<() => boolean>();

vi.mock("@tauri-apps/plugin-shell", () => ({
  open: (url: string) => mockOpenShell(url),
}));

vi.mock("../utils/tauriEnvironment", () => ({
  isTauriEnvironment: () => mockIsTauriEnvironment(),
}));

describe("external link helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenShell.mockResolvedValue(undefined);
    mockIsTauriEnvironment.mockReturnValue(false);
  });

  it("openPurchasePage is a no-op (purchase is handled externally)", async () => {
    const { openPurchasePage } = await import("../utils/externalLinks");
    const result = await openPurchasePage();
    expect(result).toBeUndefined();
    expect(mockOpenShell).not.toHaveBeenCalled();
  });
});
