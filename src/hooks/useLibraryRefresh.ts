import { useCallback } from "react";
import { refreshLibraryData } from "../store/useContentDataStore";

export function useLibraryRefresh() {
  const reloadAllData = useCallback(async () => {
    try {
      await refreshLibraryData();
    } catch (error) {
      console.error("[useLibraryRefresh] Failed to reload all data:", error);
    }
  }, []);
  return { reloadAllData };
}
