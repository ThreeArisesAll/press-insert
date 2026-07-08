const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60000;
const BYTES_PER_SECOND = 50 * 1024 * 1024;

// ponytail: fileSizeBytes is always >= 0 (from useFileInfo via fileSize ?? 0);
// the formula naturally floors to MIN_TIMEOUT_MS at 0, no guard needed.
export const computeMetadataTimeoutMs = (fileSizeBytes: number): number =>
  Math.min(MAX_TIMEOUT_MS, MIN_TIMEOUT_MS + Math.floor(fileSizeBytes / BYTES_PER_SECOND) * 1000);
