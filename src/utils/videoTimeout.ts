const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60000;
const BYTES_PER_SECOND = 50 * 1024 * 1024;

export function computeMetadataTimeoutMs(fileSizeBytes: number): number {
  if (fileSizeBytes <= 0) return MIN_TIMEOUT_MS;
  const scaled = Math.floor(fileSizeBytes / BYTES_PER_SECOND) * 1000;
  return Math.min(MAX_TIMEOUT_MS, MIN_TIMEOUT_MS + scaled);
}
