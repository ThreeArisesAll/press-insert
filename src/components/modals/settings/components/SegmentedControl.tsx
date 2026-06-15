import React from "react";

/**
 * SegmentedControl component props interface
 */
export interface SegmentedControlProps<T extends string> {
  /**
   * Label text
   */
  label: string;

  /**
   * Description text (optional)
   */
  description?: string;

  /**
   * Label style class name (optional)
   */
  labelClassName?: string;

  /**
   * Options list
   */
  options: Array<{ value: T; label: string }>;

  /**
   * Current selected value
   */
  value: T;

  /**
   * Value change callback
   */
  onChange: (value: T) => void;
}

/**
 * Get segment button style class name
 * @param isActive Whether in active state
 * @returns Style class name
 */
function getSegmentButtonClass(isActive: boolean): string {
  const baseClass = "rounded-sm p-2 text-xs uppercase transition-colors duration-200";
  return isActive ?
      `${baseClass} bg-secondary text-foreground`
    : `${baseClass} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

/**
 * Segmented control component
 * Used to display mutually exclusive option selectors in settings center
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
