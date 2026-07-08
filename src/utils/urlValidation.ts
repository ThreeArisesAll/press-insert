const MAX_URL_LENGTH = 8192;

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
  if (host.startsWith("[") && host.endsWith("]")) {
    return isPrivateIpv6(host.slice(1, -1));
  }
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
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 172 && (b & 0xf0) === 0x10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0 && b === 0 && c === 0 && d === 0) return true;
  if (a === 255 && b === 255 && c === 255 && d === 255) return true;
  if (a === 100 && (b & 0xc0) === 0x40) return true;
  return false;
}

function isPrivateIpv6(addr: string): boolean {
  const lower = addr.toLowerCase();
  if (lower === "::1") return true;
  if (lower === "::") return true;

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

  const firstHextetStr = lower.split("::")[0].split(":")[0];
  if (firstHextetStr) {
    const h = parseInt(firstHextetStr, 16);
    if (!Number.isNaN(h)) {
      if ((h & 0xfe00) === 0xfc00) return true;
      if ((h & 0xffc0) === 0xfe80) return true;
    }
  }
  return false;
}
