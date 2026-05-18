import React from "react";

/**
 * SettingsSwitchRow 组件属性接口
 */
export interface SettingsSwitchRowProps {
  /**
   * 开关标题
   */
  title: string;

  /**
   * 开关描述
   */
  description: string;

  /**
   * 当前选中状态
   */
  checked: boolean;

  /**
   * 切换回调
   */
  onToggle: () => void;

  /**
   * 是否禁用
   */
  disabled?: boolean;
}

/**
 * 设置开关行组件
 * 用于在设置中心展示可开关的选项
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
