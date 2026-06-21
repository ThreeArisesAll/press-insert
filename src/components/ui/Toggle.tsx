export function Toggle({
  on,
  onToggle,
  className = "",
  "aria-label": ariaLabel,
  disabled = false,
}: {
  on: boolean;
  onToggle?: (next: boolean) => void;
  className?: string;
  "aria-label"?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onToggle?.(!on)}
      className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors duration-200 perfect-flat ${on ? "bg-secondary" : "bg-surface-variant"} ${disabled ? "opacity-40 cursor-not-allowed" : ""} ${className}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200 ${on ? "translate-x-5" : "translate-x-0"}`}
      />
    </button>
  );
}
