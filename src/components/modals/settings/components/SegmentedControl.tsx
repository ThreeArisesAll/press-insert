import React from "react";

/**
 * SegmentedControl 组件属性接口
 */
export interface SegmentedControlProps<T extends string> {
  /**
   * 标签文本
   */
  label: string;

  /**
   * 描述文本（可选）
   */
  description?: string;

  /**
   * 标签样式类名（可选）
   */
  labelClassName?: string;

  /**
   * 选项列表
   */
  options: Array<{ value: T; label: string }>;

  /**
   * 当前选中值
   */
  value: T;

  /**
   * 值变化回调
   */
  onChange: (value: T) => void;
}

/**
 * 获取分段按钮的样式类名
 * @param isActive 是否为激活状态
 * @returns 样式类名
 */
function getSegmentButtonClass(isActive: boolean): string {
  const baseClass = "rounded-sm p-2 text-xs uppercase transition-colors duration-200";
  return isActive ?
      `${baseClass} bg-secondary text-foreground`
    : `${baseClass} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

/**
 * 分段控制组件
 * 用于在设置中心展示互斥选项的选择器
 */
export const SegmentedControl = <T extends string>({
  label,
  description,
  labelClassName = "text-sm text-foreground",
  options,
  value,
  onChange,
}: SegmentedControlProps<T>): React.JSX.Element => {
  const gridClassName = options.length === 2 ? "mt-2 grid grid-cols-2 gap-2" : "mt-2 grid grid-cols-3 gap-2";

  return (
    <div className="rounded-lg bg-surface p-4">
      <p className={labelClassName}>{label}</p>
      {description ?
        <p className="mt-1 text-xs text-foreground-variant">{description}</p>
      : null}
      <div className={gridClassName}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={getSegmentButtonClass(value === option.value)}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default SegmentedControl;
