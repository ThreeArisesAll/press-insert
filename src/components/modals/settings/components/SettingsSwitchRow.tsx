import React from "react";

/**
 * SettingsSwitchRow component props interface
 */
export interface SettingsSwitchRowProps {
  /**
   * Switch title
   */
  title: string;

  /**
   * Switch description
   */
  description: string;

  /**
   * Current checked state
   */
  checked: boolean;

  /**
   * Toggle callback
   */
  onToggle: () => void;

  /**
   * Whether disabled
   */
  disabled?: boolean;
}

/**
 * Settings switch row component
 * Used to display toggleable options in settings center
 */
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
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={onToggle}
        className={`
          relative h-6 w-11 rounded-full transition-colors duration-200 perfect-flat
          ${checked ? "bg-secondary" : "bg-surface-variant"}
          ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
        `}
      >
        <span
          className={`
            absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200
            ${checked ? "translate-x-5" : "translate-x-0"}
          `}
        />
      </button>
    </div>
  );
};

export default SettingsSwitchRow;
