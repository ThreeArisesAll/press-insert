/**
 * Read-only and write access to the underlying rapid ID buffer string.
 */
export interface RapidIdBufferAccess {
  /** Get the current buffer value. */
  getValue: () => string;
  /** Set the buffer to a new value. */
  setValue: (nextValue: string) => void;
}

/**
 * Controller for a rapid ID buffer that accumulates digit keystrokes into a
 * numeric string used for quick content lookup by ID.
 */
export interface RapidIdBufferController {
  /** Append a digit to the buffer (or replace it if `replace` is set). */
  appendDigit: (digit: string, options?: RapidIdBufferAppendOptions) => string;
  /** Remove the last digit from the buffer. */
  backspace: () => string;
  /** Clear the buffer entirely. */
  clear: () => void;
  /** Get the current buffer value. */
  getValue: () => string;
  /** Check whether the buffer contains any digits. */
  hasValue: () => boolean;
  /** Parse the buffer as an integer ID, or `null` if empty or invalid. */
  parseRapidId: () => number | null;
  /** Set the buffer to an arbitrary value. */
  setValue: (nextValue: string) => void;
}

/**
 * Options for appending a digit to the rapid ID buffer.
 */
export interface RapidIdBufferAppendOptions {
  /** When `true`, replace the entire buffer with the new digit instead of appending. */
  replace?: boolean;
}

/**
 * Append a digit to the rapid ID buffer string.
 * When `replace` is true the buffer is replaced entirely; otherwise the digit
 * is concatenated to the end.
 *
 * @param buffer - The current buffer value.
 * @param digit - The single digit character to append.
 * @param options - Append options; `replace` overrides the buffer instead of concatenating.
 * @returns The new buffer value after appending.
 */
export function appendRapidIdDigit(buffer: string, digit: string, options: RapidIdBufferAppendOptions = {}): string {
  return options.replace ? digit : buffer + digit;
}

/**
 * Parse the rapid ID buffer string into a numeric ID.
 *
 * @param buffer - The buffer string to parse.
 * @returns The parsed integer ID, or `null` if the buffer is empty or not a valid number.
 */
export function parseRapidIdBuffer(buffer: string): number | null {
  if (!buffer) {
    return null;
  }

  const rapidId = parseInt(buffer, 10);
  return Number.isNaN(rapidId) ? null : rapidId;
}

/**
 * Create a rapid ID buffer controller backed by the given access object.
 * The controller enforces a maximum buffer length and provides convenience
 * methods for digit input, backspace, clearing, and ID parsing.
 *
 * @param access - The read/write access to the underlying buffer storage.
 * @param maxLength - Maximum number of characters the buffer may hold (default 16).
 * @returns A controller object for interacting with the rapid ID buffer.
 */
export function createRapidIdBufferController(
  access: RapidIdBufferAccess,
  maxLength: number = 16,
): RapidIdBufferController {
  function setValue(nextValue: string): void {
    access.setValue(nextValue);
  }

  function getValue(): string {
    return access.getValue();
  }

  function clear(): void {
    setValue("");
  }

  function hasValue(): boolean {
    return getValue().length > 0;
  }

  function appendDigit(digit: string, options: RapidIdBufferAppendOptions = {}): string {
    const nextValue = appendRapidIdDigit(getValue(), digit, options);
    if (nextValue.length > maxLength) return getValue();
    setValue(nextValue);
    return nextValue;
  }

  function backspace(): string {
    const nextValue = getValue().slice(0, -1);
    setValue(nextValue);
    return nextValue;
  }

  function parseRapidId(): number | null {
    return parseRapidIdBuffer(getValue());
  }

  return { appendDigit, backspace, clear, getValue, hasValue, parseRapidId, setValue };
}
