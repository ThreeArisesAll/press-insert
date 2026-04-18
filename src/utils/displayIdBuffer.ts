export interface DisplayIdBufferAccess {
  getValue: () => string;
  setValue: (nextValue: string) => void;
}

export interface DisplayIdBufferController {
  appendDigit: (digit: string, options?: DisplayIdBufferAppendOptions) => string | null;
  backspace: () => string;
  clear: () => void;
  getValue: () => string;
  hasValue: () => boolean;
  parseDisplayId: () => number | null;
  setValue: (nextValue: string) => void;
}

export interface DisplayIdBufferAppendOptions {
  replace?: boolean;
}

export function appendDisplayIdDigit(
  buffer: string,
  digit: string,
  maxDigits: number,
  options: DisplayIdBufferAppendOptions = {}
): string | null {
  const nextValue = options.replace ? digit : buffer + digit;

  if (nextValue.length > maxDigits) {
    return null;
  }

  return nextValue;
}

export function parseDisplayIdBuffer(buffer: string): number | null {
  if (!buffer) {
    return null;
  }

  const displayId = parseInt(buffer, 10);
  return Number.isNaN(displayId) ? null : displayId;
}

export function createDisplayIdBufferController(
  access: DisplayIdBufferAccess,
  maxDigits: number
): DisplayIdBufferController {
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

  function appendDigit(
    digit: string,
    options: DisplayIdBufferAppendOptions = {}
  ): string | null {
    const nextValue = appendDisplayIdDigit(getValue(), digit, maxDigits, options);

    if (nextValue === null) {
      return null;
    }

    setValue(nextValue);
    return nextValue;
  }

  function backspace(): string {
    const nextValue = getValue().slice(0, -1);
    setValue(nextValue);
    return nextValue;
  }

  function parseDisplayId(): number | null {
    return parseDisplayIdBuffer(getValue());
  }

  return {
    appendDigit,
    backspace,
    clear,
    getValue,
    hasValue,
    parseDisplayId,
    setValue,
  };
}
