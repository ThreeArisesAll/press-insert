export interface RapidIdBufferAccess {
  getValue: () => string;
  setValue: (nextValue: string) => void;
}

export interface RapidIdBufferController {
  appendDigit: (digit: string, options?: RapidIdBufferAppendOptions) => string | null;
  backspace: () => string;
  clear: () => void;
  getValue: () => string;
  hasValue: () => boolean;
  parseRapidId: () => number | null;
  setValue: (nextValue: string) => void;
}

export interface RapidIdBufferAppendOptions {
  replace?: boolean;
}

export function appendRapidIdDigit(
  buffer: string,
  digit: string,
  maxDigits: number,
  options: RapidIdBufferAppendOptions = {},
): string | null {
  const nextValue = options.replace ? digit : buffer + digit;

  if (nextValue.length > maxDigits) {
    return null;
  }

  return nextValue;
}

export function parseRapidIdBuffer(buffer: string): number | null {
  if (!buffer) {
    return null;
  }

  const rapidId = parseInt(buffer, 10);
  return Number.isNaN(rapidId) ? null : rapidId;
}

export function createRapidIdBufferController(
  access: RapidIdBufferAccess,
  maxDigits: number,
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

  function appendDigit(digit: string, options: RapidIdBufferAppendOptions = {}): string | null {
    const nextValue = appendRapidIdDigit(getValue(), digit, maxDigits, options);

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

  function parseRapidId(): number | null {
    return parseRapidIdBuffer(getValue());
  }

  return {
    appendDigit,
    backspace,
    clear,
    getValue,
    hasValue,
    parseRapidId,
    setValue,
  };
}
