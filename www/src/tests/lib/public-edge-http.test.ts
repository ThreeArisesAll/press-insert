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
      " https://checkout.pressinsert.app , https://pressinsert.app/path , invalid-origin ",
      "https://pressinsert.app/payment/success",
    );

    expect(origins).toEqual([
      "https://pressinsert.app",
      "https://checkout.pressinsert.app",
    ]);
  });

  it("accepts allowed origins and rejects disallowed origins", async () => {
    const allowedOrigins = ["https://pressinsert.app"];
    const allowedRequest = new Request("https://example.com/functions/v1/create-checkout", {
      method: "POST",
      headers: {
        origin: "https://pressinsert.app",
      },
    });
    const blockedRequest = new Request("https://example.com/functions/v1/create-checkout", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
      },
    });

    expect(isOriginAllowed("https://pressinsert.app", allowedOrigins)).toBe(true);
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
    const allowedHeaders = getCorsHeaders("https://pressinsert.app", {
      allowedOrigins: ["https://pressinsert.app"],
    });
    const blockedHeaders = getCorsHeaders("https://evil.example", {
      allowedOrigins: ["https://pressinsert.app"],
    });

    expect(allowedHeaders["Access-Control-Allow-Origin"]).toBe("https://pressinsert.app");
    expect(blockedHeaders["Access-Control-Allow-Origin"]).toBeUndefined();
  });

  it("uses forwarded ip, origin, user agent, and extra parts when building fingerprints", () => {
    const request = new Request("https://example.com/functions/v1/claim-license", {
      headers: {
        origin: "https://pressinsert.app",
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
        "user-agent": "VitestBrowser/1.0",
      },
    });

    expect(getClientIp(request)).toBe("203.0.113.10");
    expect(buildRequestFingerprintSource("claim-license", request, ["token-hash"])).toBe(
      "claim-license|203.0.113.10|https://pressinsert.app|VitestBrowser/1.0|token-hash",
    );
  });
});
