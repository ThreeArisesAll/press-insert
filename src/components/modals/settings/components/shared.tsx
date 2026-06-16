// Shared atoms (SettingRow / Toggle) across settings sections.
// AsrPresetId also lives here so all sections under settings/ import from the same source.

import type { ReactNode } from "react";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`text-sm font-semibold text-foreground mb-1.5 ${className}`}>{children}</div>;
}

interface SettingRowProps {
  label: string;
  children: ReactNode;
  className?: string;
}

export function SettingRow({ label, children, className = "" }: SettingRowProps) {
  return (
    <div
      className={`grid gap-4 py-3.5 items-center ${className}`}
      style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
    >
      <div className="min-w-0 self-center">
        <div className="text-sm text-foreground">{label}</div>
      </div>
      <div className="flex items-center min-w-0">{children}</div>
    </div>
  );
}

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
      className={`relative h-6 w-11 rounded-full transition-colors duration-200 perfect-flat ${on ? "bg-secondary" : "bg-surface-variant"} ${disabled ? "opacity-50 cursor-not-allowed" : ""} ${className}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background transition-transform duration-200 ${on ? "translate-x-5" : "translate-x-0"}`}
      />
    </button>
  );
}

// ASR provider id set, one-to-one correspondence with ASR_PRESETS in ProvidersSection.tsx.
// Split into a separate type so LocalModelSection / ProvidersSection can share the same definition without circular dependency.
export type AsrPresetId =
  | "volcengine"
  | "bailian"
  | "siliconflow"
  | "zhipu"
  | "groq"
  | "whisper"
  | "openrouter"
  | "xiaomi-mimo-asr"
  | "foundry-local-whisper"
  | "sherpa-onnx-local";
