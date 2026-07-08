import { useEffect } from "react";
import { useModalStore } from "../store/useModalStore";

export function useExternalDialogRegistration(active: boolean): void {
  const registerExternalDialog = useModalStore((state) => state.registerExternalDialog);
  const unregisterExternalDialog = useModalStore((state) => state.unregisterExternalDialog);

  useEffect(() => {
    if (!active) {
      return;
    }

    registerExternalDialog();
    return () => {
      unregisterExternalDialog();
    };
  }, [active, registerExternalDialog, unregisterExternalDialog]);
}
