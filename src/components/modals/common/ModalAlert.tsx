import React, { type ReactNode } from "react";

export interface ModalAlertProps {
  children: ReactNode;
  tone?: "destructive" | "success";
  className?: string;
}

export const ModalAlert: React.FC<ModalAlertProps> = ({ children, tone = "destructive", className = "" }) => {
  const toneClassName = {
    destructive: "bg-destructive/20 text-destructive",
    success: "bg-green-600/20 text-green-600",
  }[tone];
  const role = tone === "success" ? "status" : "alert";

  return (
    <div
      className={`rounded-xl p-4 text-xs perfect-flat ${toneClassName} ${className}`}
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
    >
      {children}
    </div>
  );
};

export default ModalAlert;
