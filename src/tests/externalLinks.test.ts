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

  it("uses shell open in Tauri environments", async () => {
    mockIsTauriEnvironment.mockReturnValue(true);
    const { openPurchasePage } = await import("../utils/externalLinks");

    await openPurchasePage();

    expect(mockOpenShell).toHaveBeenCalledWith("https://press-insert.threeaa.com/purchase");
  });

  it("falls back to window.open outside Tauri", async () => {
    const windowOpenSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const { openPurchasePage } = await import("../utils/externalLinks");

    await openPurchasePage();

    expect(windowOpenSpy).toHaveBeenCalledWith(
      "https://press-insert.threeaa.com/purchase",
      "_blank",
      "noopener,noreferrer"
    );

    windowOpenSpy.mockRestore();
  });
});
