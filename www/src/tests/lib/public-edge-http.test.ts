import { describe, expect, it } from "vitest";
import {
  buildRequestFingerprintSource,
  getClientIp,
  getCorsHeaders,
  isOriginAllowed,
  parseAllowedOrigins,
  requireAllowedOrigin,
} from "../../../supabase/functions/_shared/http";

describe("public edge http helpers", () => {
  it("parses configured allowlist origins and normalizes the fallback site url", () => {
    const origins = parseAllowedOrigins(
      " https://checkout.press-insert.threeaa.com , https://press-insert.threeaa.com/path , invalid-origin ",
      "https://press-insert.threeaa.com/payment/success"
    );

    expect(origins).toEqual([
      "https://press-insert.threeaa.com",
      "https://checkout.press-insert.threeaa.com",
    ]);
  });

  it("accepts allowed origins and rejects disallowed origins", async () => {
    const allowedOrigins = ["https://press-insert.threeaa.com"];
    const allowedRequest = new Request("https://example.com/functions/v1/verify-license", {
      method: "POST",
      headers: {
        origin: "https://press-insert.threeaa.com",
      },
    });
    const blockedRequest = new Request("https://example.com/functions/v1/verify-license", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
      },
    });

    expect(isOriginAllowed("https://press-insert.threeaa.com", allowedOrigins)).toBe(true);
    expect(isOriginAllowed("https://evil.example", allowedOrigins)).toBe(false);
    expect(requireAllowedOrigin(allowedRequest, allowedOrigins).response).toBeUndefined();

    const blockedResponse = requireAllowedOrigin(blockedRequest, allowedOrigins).response;
    expect(blockedResponse?.status).toBe(403);
    await expect(blockedResponse?.json()).resolves.toMatchObject({
      success: false,
      error: "Origin not allowed",
    });
  });

  it("only emits access-control-allow-origin for allowed origins", () => {
    const allowedHeaders = getCorsHeaders("https://press-insert.threeaa.com", {
      allowedOrigins: ["https://press-insert.threeaa.com"],
    });
    const blockedHeaders = getCorsHeaders("https://evil.example", {
      allowedOrigins: ["https://press-insert.threeaa.com"],
    });

    expect(allowedHeaders["Access-Control-Allow-Origin"]).toBe("https://press-insert.threeaa.com");
    expect(blockedHeaders["Access-Control-Allow-Origin"]).toBeUndefined();
  });

  it("uses forwarded ip, origin, user agent, and extra parts when building fingerprints", () => {
    const request = new Request("https://example.com/functions/v1/verify-license", {
      headers: {
        origin: "https://press-insert.threeaa.com",
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
        "user-agent": "VitestBrowser/1.0",
      },
    });

    expect(getClientIp(request)).toBe("203.0.113.10");
    expect(buildRequestFingerprintSource("verify-license", request, ["token-hash"])).toBe(
      "verify-license|203.0.113.10|https://press-insert.threeaa.com|VitestBrowser/1.0|token-hash"
    );
  });
});
