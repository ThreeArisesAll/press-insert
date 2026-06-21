import React from "react";

const SEGMENT_BUTTON_CLASS = "rounded-sm px-3 py-2 text-xs uppercase transition-colors duration-200";

export interface SegmentedControlProps<T extends string> {
  className?: string;
  label: string;
  description?: string;
  labelClassName?: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}

function getSegmentButtonClass(isActive: boolean): string {
  return isActive ?
      `${SEGMENT_BUTTON_CLASS} bg-secondary text-foreground`
    : `${SEGMENT_BUTTON_CLASS} bg-surface-variant text-foreground-variant hover:bg-primary hover:text-foreground`;
}

export const SegmentedControl = <T extends string>({
  className,
  label,
  description,
  labelClassName = "text-sm text-foreground",
  options,
  value,
  onChange,
}: SegmentedControlProps<T>): React.JSX.Element => {
  const gridClassName = options.length === 2 ? "mt-2 grid grid-cols-2 gap-2" : "mt-2 grid grid-cols-3 gap-2";

  return (
    <div className={`rounded-xl bg-surface p-4 ${className ? ` ${className}` : ""}`}>
      <p className={labelClassName}>{label}</p>
      {description ?
        <p className="mt-1 text-xs text-foreground-variant">{description}</p>
      : null}
      <div className={gridClassName} role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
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
