import { useEffect, useRef } from "react";

export function useLibraryChangeReset(selectedLibraryId: number | null, onLibraryChange: () => void): void {
  const lastLibraryIdRef = useRef<number | null>(selectedLibraryId);

  useEffect(() => {
    if (lastLibraryIdRef.current === selectedLibraryId) {
      return;
    }

    lastLibraryIdRef.current = selectedLibraryId;
    onLibraryChange();
  }, [selectedLibraryId, onLibraryChange]);
}
