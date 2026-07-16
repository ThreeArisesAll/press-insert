import React from "react";
import { Toggle } from "./Toggle";

interface SwitchProps {
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  title,
  description,
  checked,
  onToggle,
  disabled = false,
  className,
}) => {
  return (
    <div
      className={`flex items-center justify-between rounded-xl bg-surface p-4 gap-2 ${className ? ` ${className}` : ""}`}
    >
      <div className="min-w-0">
        <p className="text-xs text-foreground">{title}</p>
        <p className="text-xs text-foreground-variant mt-1">{description}</p>
      </div>
      <Toggle on={checked} onToggle={onToggle} aria-label={title} disabled={disabled} />
    </div>
  );
};

export default Switch;
