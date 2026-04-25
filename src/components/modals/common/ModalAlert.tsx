import React, { type ElementType, type ReactNode } from "react";

export interface ModalAlertProps {
  children: ReactNode;
  tone?: "destructive" | "success";
  size?: "sm" | "md";
  role?: "alert" | "status";
  as?: ElementType;
  className?: string;
}

export const ModalAlert: React.FC<ModalAlertProps> = ({
  children,
  tone = "destructive",
  size = "md",
  role,
  as: Component = "div",
  className = "",
}) => {
  const toneClassName = {
    destructive: "border-destructive/20 bg-destructive/10 text-destructive",
    success: "border-green-500/20 bg-green-500/10 text-green-500",
  }[tone];
  const sizeClassName = {
    sm: "p-3 text-xs",
    md: "p-4 text-sm",
  }[size];
  const resolvedRole = role ?? (tone === "success" ? "status" : "alert");

  return (
    <Component
      className={`rounded-xl border font-semibold perfect-flat ${toneClassName} ${sizeClassName} ${className}`}
      role={resolvedRole}
      aria-live={resolvedRole === "alert" ? "assertive" : "polite"}
    >
      {children}
    </Component>
  );
};

export default ModalAlert;
