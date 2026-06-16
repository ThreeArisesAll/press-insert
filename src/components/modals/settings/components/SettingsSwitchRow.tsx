import React from "react";
import { Toggle } from "./shared";

interface SettingsSwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

export const SettingsSwitchRow: React.FC<SettingsSwitchRowProps> = ({
  title,
  description,
  checked,
  onToggle,
  disabled = false,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-surface p-4">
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

export default SettingsSwitchRow;
