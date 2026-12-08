export interface DetectedColorSwatch {
  rawText: string;
  canonicalHex: string;
  detailSpec: string;
  cssColor: string;
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_COLOR_RE =
  /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+|1\.0+|\d{1,3}(?:\.\d+)?%))?\s*\)$/i;

function toHexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, "0");
}

function buildSwatch(rawText: string, r: number, g: number, b: number, a: number): DetectedColorSwatch {
  const canonicalHex =
    a === 255 ?
      `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
    : `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}${toHexByte(a)}`;
  const alphaRounded = Math.round((a / 255) * 100) / 100;
  const detailSpec = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alphaRounded})`;
  return { rawText, canonicalHex, detailSpec, cssColor: detailSpec, r, g, b, a };
}

/**
 * Detect whether a text payload is a standalone CSS color token (`#RGB`, `#RGBA`,
 * `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, `rgba(...)`) suitable for a physical `0px`
 * square color-swatch card preview.
 */
export function detectColorSwatch(text: string | null | undefined): DetectedColorSwatch | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 48) return null;

  const hexMatch = HEX_COLOR_RE.exec(trimmed);
  if (hexMatch) {
    const digits = hexMatch[1];
    if (digits.length === 3 || digits.length === 4) {
      const r = parseInt(digits[0] + digits[0], 16);
      const g = parseInt(digits[1] + digits[1], 16);
      const b = parseInt(digits[2] + digits[2], 16);
      const a = digits.length === 4 ? parseInt(digits[3] + digits[3], 16) : 255;
      return buildSwatch(trimmed, r, g, b, a);
    }

    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) : 255;
    return buildSwatch(trimmed, r, g, b, a);
  }

  const rgbMatch = RGB_COLOR_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (r > 255 || g > 255 || b > 255) return null;

    const isRgba = trimmed.toLowerCase().startsWith("rgba(");
    const alphaRaw = rgbMatch[4];
    if (isRgba && alphaRaw === undefined) return null;
    if (!isRgba && alphaRaw !== undefined) return null;

    let alphaFloat = 1;
    if (alphaRaw !== undefined) {
      if (alphaRaw.endsWith("%")) {
        alphaFloat = Number(alphaRaw.slice(0, -1)) / 100;
      } else {
        alphaFloat = Number(alphaRaw);
      }
    }
    if (!Number.isFinite(alphaFloat) || alphaFloat < 0 || alphaFloat > 1) return null;

    const a = Math.round(alphaFloat * 255);
    return buildSwatch(trimmed, r, g, b, a);
  }

  return null;
}
