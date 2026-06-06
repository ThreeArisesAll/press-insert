import { useEffect } from "react";
import { useModalStore } from "../store/useModalStore";

/**
 * Register an external dialog with the modal system while the given condition is true.
 * Automatically unregisters on cleanup or when the condition becomes false.
 *
 * This follows the AGENTS.md "correct" pattern where cleanup is returned inside
 * the conditional block to avoid stale closure issues.
 *
 * @param active - Whether the external dialog should be registered
 */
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
