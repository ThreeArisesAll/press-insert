/**
 * InsertWindow Component
 *
 * Quick insert window container component
 * Only responsible for:
 * 1. Listening for Insert key events (via useQuickInsertWindow hook)
 *
 * Enter key quick insert logic has been moved to useQuickInsertKeyHandler hook
 */

import React, { useEffect } from "react";
import { useQuickInsertWindow, QuickInsertState } from "../hooks/useQuickInsertWindow";

export interface InsertWindowProps {
  children: React.ReactNode;
  /** Window state change callback */
  onStateChange?: (state: QuickInsertState) => void;
  /** Content inserted successfully callback */
  onContentInserted?: (message: string, needsManualPaste: boolean) => void;
}

/**
 * Quick Insert Window Component
 *
 * @example
 * ```tsx
 * <InsertWindow
 *   onStateChange={(state) => console.log('Window state:', state)}
 *   onContentInserted={(msg, manual) => showToast(msg)}
 * >
 *   <App />
 * </InsertWindow>
 * ```
 */
export const InsertWindow: React.FC<InsertWindowProps> = ({
  children,
  onStateChange,
  onContentInserted,
}) => {
  // Use quick insert hook for Insert key handling and window state management
  const quickInsert = useQuickInsertWindow({
    onContentInserted: (result) => {
      onContentInserted?.(result.message, result.needs_manual_paste);
    },
  });

  useEffect(() => {
    onStateChange?.(quickInsert.state);
  }, [onStateChange, quickInsert.state]);

  return (
    <div
      className="insert-window"
      style={{
        minHeight: "100vh",
        minWidth: "100vw",
      }}
    >
      {children}
    </div>
  );
};

export default InsertWindow;
