/**
 * Dynamic metadata-load timeout for `<video preload="metadata">`.
 *
 * The fixed 5s timeout was too tight for large MP4 files whose `moov` atom
 * sits at the end (no faststart optimization) — Range requests must walk
 * from the end backward to find the moov, which can take seconds on a slow
 * disk for multi-GB files.
 *
 * Formula: 5s minimum + 1s per 50MB of file size, capped at 60s.
 * Tuned empirically: a 1GB faststart-less MP4 over SSD needs ~20s on macOS.
 */

const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60000;
const BYTES_PER_SECOND = 50 * 1024 * 1024; // 50MB/s expected effective fetch rate

/**
 * Compute the metadata-load timeout for a video file.
 *
 * @param fileSizeBytes file size in bytes (0 if unknown)
 * @returns timeout in milliseconds, between 5000 and 60000 inclusive
 */
export function computeMetadataTimeoutMs(fileSizeBytes: number): number {
  if (fileSizeBytes <= 0) return MIN_TIMEOUT_MS;
  const scaled = Math.floor(fileSizeBytes / BYTES_PER_SECOND) * 1000;
  return Math.min(MAX_TIMEOUT_MS, MIN_TIMEOUT_MS + scaled);
}
