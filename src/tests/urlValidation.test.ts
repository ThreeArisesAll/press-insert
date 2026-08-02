import { describe, expect, it } from "vitest";
import { isValidHttpUrl } from "../utils/urlValidation";

describe("isValidHttpUrl", () => {
  it.each([
    "https://example.com",
    "http://example.com",
    "https://example.com/path?q=1#frag",
    "https://example.com:8080/",
    "https://1.1.1.1/",
    "https://[2606:4700:4700::1111]/",
  ])("accepts public HTTP URL %s", (url) => {
    expect(isValidHttpUrl(url)).toBe(true);
  });

  it.each([
    "https://localhost",
    "http://localhost:3000/",
    "https://sub.localhost/",
    "http://127.0.0.1/x",
    "http://10.0.0.1/",
    "http://192.168.1.1/",
    "http://172.16.0.1/",
    "http://169.254.169.254/",
    "http://100.64.0.1/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fdfe:dcba:9876::7e]/",
  ])("accepts local or reserved HTTP URL %s", (url) => {
    expect(isValidHttpUrl(url)).toBe(true);
  });

  it("accepts URL with surrounding whitespace", () => {
    expect(isValidHttpUrl("  https://example.com  ")).toBe(true);
  });

  it("rejects URL exceeding 8192 characters", () => {
    const longUrl = "https://example.com/" + "a".repeat(8192 - "https://example.com/".length + 1);
    expect(isValidHttpUrl(longUrl)).toBe(false);
  });

  it("accepts URL exactly at 8192 characters", () => {
    const exactUrl = "https://example.com/" + "a".repeat(8192 - "https://example.com/".length);
    expect(isValidHttpUrl(exactUrl)).toBe(true);
  });

  it.each(["", "   ", "foo", "not a url", "http://", "https://"])("rejects invalid URL %j", (url) => {
    expect(isValidHttpUrl(url)).toBe(false);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/",
    "mailto:test@example.com",
  ])("rejects non-HTTP URL %s", (url) => {
    expect(isValidHttpUrl(url)).toBe(false);
  });
});
