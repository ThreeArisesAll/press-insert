/**
 * Structured error handling for Tauri IPC.
 *
 * The Rust backend's `PressInsertError` serializes as `{ kind, message }`
 * across the IPC boundary. Commands that still return `Result<T, String>`
 * produce a plain string rejection. This module normalizes both shapes into
 * a single `StructuredError` so UI code never needs to guess.
 */

/** Error kind tags matching the Rust `PressInsertError` variants. */
export type PressInsertErrorKind = "Database" | "Io" | "Validation" | "NotFound" | "PermissionDenied" | "Internal";

/** Normalized error shape produced by `normalizeError`. */
export interface StructuredError {
  kind: PressInsertErrorKind;
  message: string;
}

/**
 * Shape of the rejection value from commands returning `PressInsertError`.
 * Commands still returning `Result<T, String>` reject with a bare `string`.
 */
interface SerializedPressInsertError {
  kind: string;
  message: string;
}

function isStructured(value: unknown): value is SerializedPressInsertError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    typeof (value as Record<string, unknown>).kind === "string" &&
    "message" in value &&
    typeof (value as Record<string, unknown>).message === "string"
  );
}

/**
 * Normalize any rejection value from `invoke()` into a `StructuredError`.
 *
 * Handles three shapes:
 * 1. `{ kind, message }` — from commands returning `PressInsertError`
 * 2. `string` — from commands still returning `Result<T, String>`
 * 3. `Error` — from unexpected JS-side throws
 */
export function normalizeError(error: unknown): StructuredError {
  if (isStructured(error)) {
    return { kind: error.kind as PressInsertErrorKind, message: error.message };
  }
  if (typeof error === "string") {
    return { kind: "Internal", message: error };
  }
  if (error instanceof Error) {
    return { kind: "Internal", message: error.message };
  }
  return { kind: "Internal", message: String(error) };
}

/**
 * Extract just the human-readable message from any rejection value.
 *
 * Drop-in replacement for `error instanceof Error ? error.message : String(error)`.
 */
export function errorMessage(error: unknown): string {
  return normalizeError(error).message;
}
