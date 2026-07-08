import { useEffect, useRef } from "react";
import type { LibraryId } from "../types";

export function useLibraryChangeReset(selectedLibraryId: LibraryId | null, onLibraryChange: () => void): void {
  const lastLibraryIdRef = useRef<LibraryId | null>(selectedLibraryId);

  useEffect(() => {
    if (lastLibraryIdRef.current === selectedLibraryId) {
      return;
    }

    lastLibraryIdRef.current = selectedLibraryId;
    onLibraryChange();
  }, [selectedLibraryId, onLibraryChange]);
}
