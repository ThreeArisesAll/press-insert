/**
 * Maximum allowed URL length. Most servers reject URLs longer than ~8KB
 * (HTTP 414 URI Too Long). Rejecting early avoids wasting a pre-flight
 * HEAD request on URLs that will never succeed.
 */
const MAX_URL_LENGTH = 8192;

/**
 * Validates that `value` is a public http(s) URL safe to persist or fetch.
 *
 * Mirrors the host-level checks of the backend `validate_url_not_internal`
 * (src-tauri/src/screenshot/mod.rs). DNS-based rebinding checks stay
 * server-side; this function only inspects the host as written in the URL.
 *
 * Rejects:
 * - empty / whitespace-only input
 * - URLs exceeding MAX_URL_LENGTH
 * - non-http(s) schemes (javascript:, data:, file:, ftp:, mailto:, ...)
 * - missing or empty host
 * - "localhost" or any "*.localhost" hostname
 * - private/reserved IP literals: IPv4 loopback/RFC1918/link-local/
 *   broadcast/unspecified/CGNAT, IPv6 loopback/unspecified/ULA/link-local,
 *   and IPv4-mapped IPv6 whose inner IPv4 is private.
 */
export function isValidPublicHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.length > MAX_URL_LENGTH) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;

  if (host === "localhost" || host.endsWith(".localhost")) {
    return false;
  }

  if (isPrivateIpHost(host)) {
    return false;
  }

  return true;
}

function isPrivateIpHost(host: string): boolean {
  // IPv6 literal — URL.hostname returns the "[...]" serialized form.
  if (host.startsWith("[") && host.endsWith("]")) {
    return isPrivateIpv6(host.slice(1, -1));
  }
  // Some implementations return IPv6 without brackets.
  if (host.includes(":")) {
    return isPrivateIpv6(host);
  }
  const v4 = parseIpv4(host);
  return v4 ? isPrivateIpv4(v4) : false;
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = parseInt(p, 10);
    if (n > 255) return null;
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isPrivateIpv4(o: [number, number, number, number]): boolean {
  const [a, b, c, d] = o;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 172 && (b & 0xf0) === 0x10) return true; // 172.16.0.0/12 (b: 16-31)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 0 && b === 0 && c === 0 && d === 0) return true; // 0.0.0.0 unspecified
  if (a === 255 && b === 255 && c === 255 && d === 255) return true; // broadcast
  if (a === 100 && (b & 0xc0) === 0x40) return true; // 100.64.0.0/10 CGNAT (b: 64-127)
  return false;
}

function isPrivateIpv6(addr: string): boolean {
  const lower = addr.toLowerCase();
  if (lower === "::1") return true; // loopback
  if (lower === "::") return true; // unspecified

  // IPv4-mapped (::ffff:0:0/96). The URL serializer emits the hex form
  // "::ffff:HHHH:HHHH"; accept the dotted-quad form too for safety.
  const v4MappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4MappedHex) {
    const h1 = parseInt(v4MappedHex[1], 16);
    const h2 = parseInt(v4MappedHex[2], 16);
    return isPrivateIpv4([(h1 >> 8) & 0xff, h1 & 0xff, (h2 >> 8) & 0xff, h2 & 0xff]);
  }
  const v4MappedDotted = lower.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4MappedDotted) {
    const v4 = parseIpv4(v4MappedDotted[1]);
    if (v4) return isPrivateIpv4(v4);
  }

  // Prefix checks using the first hextet (valid when the address does not
  // start with "::"). fc00::/7 ULA, fe80::/10 link-local.
  const firstHextetStr = lower.split("::")[0].split(":")[0];
  if (firstHextetStr) {
    const h = parseInt(firstHextetStr, 16);
    if (!Number.isNaN(h)) {
      if ((h & 0xfe00) === 0xfc00) return true; // fc00::/7
      if ((h & 0xffc0) === 0xfe80) return true; // fe80::/10
    }
  }
  return false;
}
