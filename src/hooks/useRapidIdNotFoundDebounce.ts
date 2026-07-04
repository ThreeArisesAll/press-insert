import { useEffect } from "react";

/**
 * Delay (ms) before a non-matching Rapid ID surfaces an advisory not-found
 * error while the user pauses typing.
 */
export const RAPID_ID_NOT_FOUND_DEBOUNCE_MS = 1000;

export interface IdInputError {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * Debounced not-found detection shared by useQuickInsert and useComboInsert.
 * Surfaces an advisory error after a typing pause, without requiring Enter.
 * Confirmed errors (set by the caller on Enter/flush) take precedence.
 */
export function useRapidIdNotFoundDebounce(options: {
  isActive: boolean;
  buffer: string;
  hasMatch: boolean;
  errorKey: string;
  hasConfirmedError: () => boolean;
  setAdvisoryError: (error: IdInputError | null) => void;
}): void {
  const { isActive, buffer, hasMatch, errorKey, hasConfirmedError, setAdvisoryError } = options;

  useEffect(() => {
    if (!isActive || !buffer || hasMatch) {
      setAdvisoryError(null);
      return;
    }

    const targetId = parseInt(buffer, 10);
    if (Number.isNaN(targetId)) {
      setAdvisoryError(null);
      return;
    }

    setAdvisoryError(null);

    const timer = setTimeout(() => {
      if (hasConfirmedError()) return;
      setAdvisoryError({ key: errorKey, params: { id: String(targetId) } });
    }, RAPID_ID_NOT_FOUND_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [isActive, buffer, hasMatch, errorKey, hasConfirmedError, setAdvisoryError]);
}
