import React from "react";
import { Toggle } from "./Toggle";

interface SettingsSwitchProps {
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}

export const SettingsSwitch: React.FC<SettingsSwitchProps> = ({
  title,
  description,
  checked,
  onToggle,
  disabled = false,
  className,
}) => {
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-lg bg-surface p-4${className ? ` ${className}` : ""}`}
    >
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-foreground">{title}</p>
        <p className="text-xs text-foreground-variant">{description}</p>
      </div>
      <Toggle
        on={checked}
        onToggle={onToggle}
        aria-label={title}
        disabled={disabled}
        className={disabled ? "" : "cursor-pointer"}
      />
    </div>
  );
};

export default SettingsSwitch;
