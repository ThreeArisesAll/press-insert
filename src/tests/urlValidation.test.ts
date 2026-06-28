import { describe, expect, it } from "vitest";
import { isValidPublicHttpUrl } from "../utils/urlValidation";

describe("isValidPublicHttpUrl", () => {
  // -- Valid public http(s) URLs --

  it("accepts plain https URL", () => {
    expect(isValidPublicHttpUrl("https://example.com")).toBe(true);
  });

  it("accepts plain http URL", () => {
    expect(isValidPublicHttpUrl("http://example.com")).toBe(true);
  });

  it("accepts URL with path and query", () => {
    expect(isValidPublicHttpUrl("https://example.com/path?q=1#frag")).toBe(true);
  });

  it("accepts URL with explicit port", () => {
    expect(isValidPublicHttpUrl("https://example.com:8080/")).toBe(true);
  });

  it("accepts subdomain", () => {
    expect(isValidPublicHttpUrl("https://sub.example.com/")).toBe(true);
  });

  it("accepts public IPv4 literal", () => {
    expect(isValidPublicHttpUrl("https://1.1.1.1/")).toBe(true);
  });

  it("accepts public IPv4 literal (Cloudflare DNS)", () => {
    expect(isValidPublicHttpUrl("https://8.8.8.8/")).toBe(true);
  });

  it("accepts public IPv6 literal", () => {
    expect(isValidPublicHttpUrl("https://[2606:4700:4700::1111]/")).toBe(true);
  });

  it("accepts URL with surrounding whitespace (trims first)", () => {
    expect(isValidPublicHttpUrl("  https://example.com  ")).toBe(true);
  });

  // -- Empty / non-URL input --

  it("rejects empty string", () => {
    expect(isValidPublicHttpUrl("")).toBe(false);
  });

  it("rejects whitespace-only string", () => {
    expect(isValidPublicHttpUrl("   ")).toBe(false);
  });

  // -- Length boundary --

  it("rejects URL exceeding 8192 characters", () => {
    const longUrl = "https://example.com/" + "a".repeat(8192 - "https://example.com/".length + 1);
    expect(longUrl.length).toBeGreaterThan(8192);
    expect(isValidPublicHttpUrl(longUrl)).toBe(false);
  });

  it("accepts URL exactly at 8192 characters", () => {
    const exactUrl = "https://example.com/" + "a".repeat(8192 - "https://example.com/".length);
    expect(exactUrl.length).toBe(8192);
    expect(isValidPublicHttpUrl(exactUrl)).toBe(true);
  });

  it("rejects plain text without scheme", () => {
    expect(isValidPublicHttpUrl("foo")).toBe(false);
  });

  it("rejects text with spaces", () => {
    expect(isValidPublicHttpUrl("not a url")).toBe(false);
  });

  // -- Bad schemes --

  it("rejects javascript: scheme", () => {
    expect(isValidPublicHttpUrl("javascript:alert(1)")).toBe(false);
  });

  it("rejects data: scheme", () => {
    expect(isValidPublicHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });

  it("rejects file: scheme", () => {
    expect(isValidPublicHttpUrl("file:///etc/passwd")).toBe(false);
  });

  it("rejects ftp: scheme", () => {
    expect(isValidPublicHttpUrl("ftp://example.com/")).toBe(false);
  });

  it("rejects mailto: scheme", () => {
    expect(isValidPublicHttpUrl("mailto:test@example.com")).toBe(false);
  });

  // -- Missing / empty host --

  it("rejects http:// with no host", () => {
    expect(isValidPublicHttpUrl("http://")).toBe(false);
  });

  it("rejects https:// with no host", () => {
    expect(isValidPublicHttpUrl("https://")).toBe(false);
  });

  // Note: `http:///path` is NOT a reliable empty-host case — the WHATWG URL
  // parser reinterprets it as host="path", so it is treated as a valid
  // (if non-resolvable) hostname. Truly empty-host cases (`http://`,
  // `https://`) throw and are rejected, as asserted above.

  // -- localhost hostnames --

  it("rejects localhost", () => {
    expect(isValidPublicHttpUrl("https://localhost")).toBe(false);
  });

  it("rejects localhost with port", () => {
    expect(isValidPublicHttpUrl("http://localhost:3000/")).toBe(false);
  });

  it("rejects subdomain of localhost", () => {
    expect(isValidPublicHttpUrl("https://sub.localhost/")).toBe(false);
  });

  // -- Private / reserved IPv4 literals (mirrors backend is_private_ip) --

  it("rejects 127.0.0.1 loopback", () => {
    expect(isValidPublicHttpUrl("http://127.0.0.1/x")).toBe(false);
  });

  it("rejects any 127.0.0.0/8 loopback address", () => {
    expect(isValidPublicHttpUrl("http://127.1.2.3/")).toBe(false);
  });

  it("rejects 10.0.0.1 (RFC1918)", () => {
    expect(isValidPublicHttpUrl("http://10.0.0.1/")).toBe(false);
  });

  it("rejects 192.168.1.1 (RFC1918)", () => {
    expect(isValidPublicHttpUrl("http://192.168.1.1/")).toBe(false);
  });

  it("rejects 172.16.0.1 (RFC1918 start)", () => {
    expect(isValidPublicHttpUrl("http://172.16.0.1/")).toBe(false);
  });

  it("rejects 172.31.255.255 (RFC1918 end)", () => {
    expect(isValidPublicHttpUrl("http://172.31.255.255/")).toBe(false);
  });

  it("allows 172.32.0.1 (just outside RFC1918)", () => {
    expect(isValidPublicHttpUrl("http://172.32.0.1/")).toBe(true);
  });

  it("rejects 169.254.169.254 link-local", () => {
    expect(isValidPublicHttpUrl("http://169.254.169.254/")).toBe(false);
  });

  it("rejects 0.0.0.0 unspecified", () => {
    expect(isValidPublicHttpUrl("http://0.0.0.0/")).toBe(false);
  });

  it("rejects 255.255.255.255 broadcast", () => {
    expect(isValidPublicHttpUrl("http://255.255.255.255/")).toBe(false);
  });

  it("rejects 100.64.0.1 CGNAT start", () => {
    expect(isValidPublicHttpUrl("http://100.64.0.1/")).toBe(false);
  });

  it("rejects 100.127.255.255 CGNAT end", () => {
    expect(isValidPublicHttpUrl("http://100.127.255.255/")).toBe(false);
  });

  it("allows 100.63.255.255 (just before CGNAT)", () => {
    expect(isValidPublicHttpUrl("http://100.63.255.255/")).toBe(true);
  });

  it("allows 100.128.0.1 (just after CGNAT)", () => {
    expect(isValidPublicHttpUrl("http://100.128.0.1/")).toBe(true);
  });

  // -- Private / reserved IPv6 literals --

  it("rejects [::1] IPv6 loopback", () => {
    expect(isValidPublicHttpUrl("http://[::1]/")).toBe(false);
  });

  it("rejects [::] IPv6 unspecified", () => {
    expect(isValidPublicHttpUrl("http://[::]/")).toBe(false);
  });

  it("rejects [fc00::1] IPv6 unique local", () => {
    expect(isValidPublicHttpUrl("http://[fc00::1]/")).toBe(false);
  });

  it("rejects [fd00::1] IPv6 unique local", () => {
    expect(isValidPublicHttpUrl("http://[fd00::1]/")).toBe(false);
  });

  it("rejects [fe80::1] IPv6 link-local", () => {
    expect(isValidPublicHttpUrl("http://[fe80::1]/")).toBe(false);
  });

  it("rejects [::ffff:127.0.0.1] IPv4-mapped loopback", () => {
    expect(isValidPublicHttpUrl("http://[::ffff:127.0.0.1]/")).toBe(false);
  });

  it("rejects [::ffff:10.0.0.1] IPv4-mapped private", () => {
    expect(isValidPublicHttpUrl("http://[::ffff:10.0.0.1]/")).toBe(false);
  });

  it("allows [::ffff:8.8.8.8] IPv4-mapped public", () => {
    expect(isValidPublicHttpUrl("http://[::ffff:8.8.8.8]/")).toBe(true);
  });
});
