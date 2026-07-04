import React, { useEffect } from "react";
import { useQuickInsertWindow, QuickInsertState } from "../hooks/useQuickInsertWindow";

export interface InsertWindowProps {
  children: React.ReactNode;
  onStateChange?: (state: QuickInsertState) => void;
}

export const InsertWindow: React.FC<InsertWindowProps> = ({ children, onStateChange }) => {
  const quickInsert = useQuickInsertWindow();

  useEffect(() => {
    onStateChange?.(quickInsert.state);
  }, [onStateChange, quickInsert.state]);

  return (
    <div className="insert-window" style={{ minHeight: "100vh", minWidth: "100vw" }}>
      {children}
    </div>
  );
};

export default InsertWindow;
