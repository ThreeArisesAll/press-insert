// 共享在设置各 section 间的原子（SettingRow / Toggle / inputStyle）。
// AsrPresetId 也放在这里，让 settings/ 下各 section 都从同一处来源拿。

import type { ReactNode } from "react";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`text-sm font-semibold text-foreground mb-1.5 ${className}`}>{children}</div>;
}

// 页面瘦身：设置页描述文案全部隐藏（保留组件签名 + 调用点，便于需要时恢复）。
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

// 页面瘦身：不再渲染每行的描述小字（desc 仍保留在 props 里，调用点无需改、便于恢复）。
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
        style={{ boxShadow: "0 1px 2px rgba(0,0,0,.25), 0 0 0 0.5px rgba(0,0,0,.04)" }}
      />
    </button>
  );
}

export const inputStyle = {
  flex: 1,
  height: 32,
  padding: "0 10px",
  border: "0.5px solid var(--ol-line-strong)",
  borderRadius: 8,
  fontSize: 12.5,
  fontFamily: "inherit",
  outline: "none",
  background: "var(--ol-surface-2)",
  width: "100%",
  maxWidth: 360,
  transition: "background 0.16s var(--ol-motion-quick), border-color 0.16s var(--ol-motion-quick)",
};

// Tailwind 版本的 inputStyle，用于新的 Tailwind 组件
export const inputStyleClasses =
  "flex-1 h-8 px-2.5 border border-border/40 rounded-sm text-xs font-normal font-inherit outline-none bg-surface-variant w-full max-w-[360px] transition-colors duration-200";

// ASR provider id 集合，跟 ProvidersSection.tsx::ASR_PRESETS 一一对应。
// 拆成独立类型让 LocalModelSection / ProvidersSection 都能用同一份不互相依赖。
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
  | "sherpa-onnx-local"
  | "local-qwen3";
