import React from "react";
import { useQuickInsertWindow } from "../hooks/useQuickInsertWindow";

export interface InsertWindowProps {
  children: React.ReactNode;
}

export const InsertWindow: React.FC<InsertWindowProps> = ({ children }) => {
  useQuickInsertWindow();

  return (
    <div className="insert-window" style={{ minHeight: "100vh", minWidth: "100vw" }}>
      {children}
    </div>
  );
};

export default InsertWindow;
