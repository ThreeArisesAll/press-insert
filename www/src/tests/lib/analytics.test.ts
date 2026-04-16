import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeAttribution, trackEvent } from "@/lib/analytics";

describe("analytics attribution context", () => {
  const gtagMock = vi.fn();
  const storage = new Map<string, string>();

  beforeEach(() => {
    vi.clearAllMocks();
    storage.clear();

    window.gtag = gtagMock;

    const localStorageMock = window.localStorage as unknown as {
      getItem: ReturnType<typeof vi.fn>;
      setItem: ReturnType<typeof vi.fn>;
      removeItem: ReturnType<typeof vi.fn>;
      clear: ReturnType<typeof vi.fn>;
    };

    localStorageMock.getItem.mockImplementation((key: string) => storage.get(key) ?? null);
    localStorageMock.setItem.mockImplementation((key: string, value: string) => {
      storage.set(key, value);
    });
    localStorageMock.removeItem.mockImplementation((key: string) => {
      storage.delete(key);
    });
    localStorageMock.clear.mockImplementation(() => {
      storage.clear();
    });
  });

  it("persists first-touch UTM and attaches stable session_id on attributed events", () => {
    initializeAttribution("?utm_source=google&utm_medium=cpc&utm_campaign=spring_launch");
    trackEvent("download_click", {
      source: "download_page",
      platform: "windows",
      direct_asset: true,
    });

    const firstCall = gtagMock.mock.calls[0];
    expect(firstCall[0]).toBe("event");
    expect(firstCall[1]).toBe("download_click");
    expect(firstCall[2]).toMatchObject({
      source: "download_page",
      platform: "windows",
      direct_asset: true,
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "spring_launch",
    });
    expect(firstCall[2].session_id).toBeTypeOf("string");

    initializeAttribution("?utm_source=twitter&utm_medium=social&utm_campaign=override_attempt");
    trackEvent("checkout_start", { source: "pricing", has_email: false });

    const secondCall = gtagMock.mock.calls[1];
    expect(secondCall[1]).toBe("checkout_start");
    expect(secondCall[2]).toMatchObject({
      source: "pricing",
      has_email: false,
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "spring_launch",
      session_id: firstCall[2].session_id,
    });
  });

  it("does not auto-append attribution to non-priority events", () => {
    initializeAttribution("?utm_source=google&utm_medium=cpc&utm_campaign=spring_launch");
    trackEvent("cta_click", { cta_id: "hero_download", location: "hero" });

    const eventParams = gtagMock.mock.calls[0][2] as Record<string, unknown>;
    expect(eventParams).toMatchObject({
      cta_id: "hero_download",
      location: "hero",
    });
    expect(eventParams.session_id).toBeUndefined();
    expect(eventParams.utm_source).toBeUndefined();
  });

  it("attaches attribution context to remediation outbound events", () => {
    initializeAttribution("?utm_source=google&utm_medium=cpc&utm_campaign=retargeting");
    trackEvent("outbound_click", {
      source: "payment_failed",
      destination: "https://github.com/tritrk/PressInsert/blob/main/docs/USER_GUIDE.md",
      destination_type: "help_center",
    });

    const eventParams = gtagMock.mock.calls[0][2] as Record<string, unknown>;
    expect(eventParams).toMatchObject({
      source: "payment_failed",
      destination_type: "help_center",
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "retargeting",
    });
    expect(eventParams.session_id).toBeTypeOf("string");
  });
});
