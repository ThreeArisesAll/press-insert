// Shared atoms (SettingRow / Toggle) across settings sections.
// AsrPresetId also lives here so all sections under settings/ import from the same source.

import type { ReactNode } from "react";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`text-sm font-semibold text-foreground mb-1.5 ${className}`}>{children}</div>;
}

// Page slimming: all settings description text is hidden (component signature + call sites preserved for easy restoration).
export function SectionDesc(_props: { children: ReactNode; className?: string }) {
  return null;
}

interface SettingRowProps {
  label: string;
  desc?: string;
  children: ReactNode;
  controlWidth?: number | string;
  className?: string;
}

// Page slimming: row description text (desc) is no longer rendered (still kept in props, call sites unchanged for easy restoration).
export function SettingRow({ label, children, controlWidth, className = "" }: SettingRowProps) {
  return (
    <div
      className={`grid gap-4 py-3.5 border-t border-border/20 items-center ${className}`}
      style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
    >
      <div className="min-w-0 self-center">
        <div className="text-sm font-medium text-foreground">{label}</div>
      </div>
      <div className="flex items-center min-w-0" style={{ width: controlWidth ?? "auto" }}>
        {children}
      </div>
    </div>
  );
}

export function Toggle({
  on,
  onToggle,
  className = "",
}: {
  on: boolean;
  onToggle?: (next: boolean) => void;
  className?: string;
}) {
  return (
    <button
      onClick={() => onToggle?.(!on)}
      className={`relative h-5 w-9 rounded-full transition-colors duration-200 perfect-flat ${on ? "bg-secondary" : "bg-surface-variant"} ${className}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-background transition-transform duration-200 ${on ? "translate-x-[18px]" : "translate-x-0.5"}`}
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
