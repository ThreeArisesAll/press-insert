import { useCallback } from "react";
import { useNotificationStore } from "../store";

export function useAppNotice() {
  const enqueue = useNotificationStore((state) => state.enqueue);
  return useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueue({ message, type });
    },
    [enqueue],
  );
}
