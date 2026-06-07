import { useEffect, useRef } from "react";

/**
 * Calls `onLibraryChange` when `selectedLibraryId` changes.
 * Manages the `lastLibraryIdRef` internally to detect library switches.
 * Shared by useQuickInsert and useComboInsert.
 */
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
