import React, { type ElementType, type ReactNode } from "react";

export interface ModalAlertProps {
  children: ReactNode;
  tone?: "destructive" | "success";
  role?: "alert" | "status";
  as?: ElementType;
  className?: string;
}

export const ModalAlert: React.FC<ModalAlertProps> = ({
  children,
  tone = "destructive",
  role,
  as: Component = "div",
  className = "",
}) => {
  const toneClassName = {
    destructive: "bg-destructive/20 text-destructive",
    success: "bg-green-600/20 text-green-600",
  }[tone];
  const resolvedRole = role ?? (tone === "success" ? "status" : "alert");

  return (
    <Component
      className={`rounded-xl p-4 text-xs perfect-flat ${toneClassName} ${className}`}
      role={resolvedRole}
      aria-live={resolvedRole === "alert" ? "assertive" : "polite"}
    >
      {children}
    </Component>
  );
};

export default ModalAlert;
