// Shared atoms (SectionTitle / SettingRow) across settings sections.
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

// ASR provider id set, one-to-one correspondence with ASR_PRESETS in ProvidersSection.tsx.
// Split into a separate type so LocalModel / ProvidersSection can share the same definition without circular dependency.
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
