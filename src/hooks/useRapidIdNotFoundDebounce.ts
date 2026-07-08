import { useEffect } from "react";
import type { QuickInsertError } from "../store/useQuickInsertStore";

export const RAPID_ID_NOT_FOUND_DEBOUNCE_MS = 1000;

export function useRapidIdNotFoundDebounce(options: {
  isActive: boolean;
  buffer: string;
  hasMatch: boolean;
  errorKey: string;
  hasConfirmedError: () => boolean;
  setAdvisoryError: (error: QuickInsertError | null) => void;
}): void {
  const { isActive, buffer, hasMatch, errorKey, hasConfirmedError, setAdvisoryError } = options;

  useEffect(() => {
    if (!isActive || !buffer || hasMatch) {
      setAdvisoryError(null);
      return;
    }

    setAdvisoryError(null);

    const timer = setTimeout(() => {
      if (hasConfirmedError()) return;
      setAdvisoryError({ key: errorKey, params: { id: buffer } });
    }, RAPID_ID_NOT_FOUND_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [isActive, buffer, hasMatch, errorKey, hasConfirmedError, setAdvisoryError]);
}
