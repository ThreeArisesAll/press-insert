import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../components/Icon";

interface PageHeaderProps {
  kicker?: string;
  title: string;
  desc?: string;
  right?: ReactNode;
  titleRight?: ReactNode;
}

export function PageHeader({ kicker, title, desc, right, titleRight }: PageHeaderProps) {
  return (
    <div className="flex items-start justify-between gap-6 mb-6">
      <div className="min-w-0">
        {kicker && (
          <div className="text-[11px] font-semibold tracking-widest uppercase text-foreground-variant mb-2">
            {kicker}
          </div>
        )}
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="m-0 text-[26px] font-semibold tracking-tight text-foreground">{title}</h1>
          {titleRight}
        </div>
        {desc && <p className="mt-2 mb-0 text-[13px] text-foreground-variant max-w-[640px] leading-relaxed">{desc}</p>}
      </div>
      {right}
    </div>
  );
}

interface CardProps {
  children: ReactNode;
  style?: CSSProperties;
  padding?: number;
  glassy?: boolean;
  className?: string;
}

export function Card({ children, style, padding, glassy = false, className }: CardProps) {
  const baseClasses = "rounded-lg border border-border/20 bg-surface p-4";
  const glassyClasses = glassy ? " backdrop-blur-xl saturate-150 bg-background/55" : "";
  const combinedClasses = `${baseClasses}${glassyClasses}${className ? ` ${className}` : ""}`.trim();

  return (
    <div className={combinedClasses} style={{ ...(padding !== undefined ? { padding } : {}), ...style }}>
      {children}
    </div>
  );
}

export type PillTone = "default" | "blue" | "ok" | "outline" | "dark";
export type PillSize = "sm" | "md";

interface PillProps {
  children: ReactNode;
  tone?: PillTone;
  size?: PillSize;
  style?: CSSProperties;
}

const PILL_TONE_CLASSES: Record<PillTone, string> = {
  default: "bg-foreground/5 text-foreground border-transparent",
  blue: "bg-primary/15 text-primary border-transparent",
  ok: "bg-green-500/15 text-green-600 dark:text-green-400 border-transparent",
  outline: "bg-transparent text-foreground-variant border-border",
  dark: "bg-foreground text-background border-transparent",
};

const PILL_SIZE_CLASSES: Record<PillSize, string> = {
  sm: "px-2 py-[2px] text-[10.5px]",
  md: "px-2.5 py-1 text-[11.5px]",
};

export function Pill({ children, tone = "default", size = "md", style }: PillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap shrink-0 ${PILL_TONE_CLASSES[tone]} ${PILL_SIZE_CLASSES[size]}`}
      style={style}
    >
      {children}
    </span>
  );
}

export type BtnVariant = "primary" | "blue" | "ghost" | "soft";
export type BtnSize = "sm" | "md";

interface BtnProps {
  children: ReactNode;
  variant?: BtnVariant;
  size?: BtnSize;
  icon?: string;
  style?: CSSProperties;
  onClick?: () => void;
  disabled?: boolean;
}

const BTN_VARIANT_CLASSES: Record<BtnVariant, string> = {
  primary: "bg-foreground text-background border-transparent shadow-sm",
  blue: "bg-primary text-primary-foreground border-transparent shadow-sm",
  ghost: "bg-transparent text-foreground border-border",
  soft: "bg-foreground/[0.04] text-foreground border-transparent",
};

const BTN_SIZE_CLASSES: Record<BtnSize, string> = {
  sm: "px-2.5 py-[5px] text-xs",
  md: "px-3.5 py-[7px] text-[12.5px]",
};

export function Btn({ children, variant = "ghost", size = "md", icon, style, onClick, disabled = false }: BtnProps) {
  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-lg border font-medium font-inherit transition-colors duration-200 ${
        disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"
      } ${BTN_VARIANT_CLASSES[variant]} ${BTN_SIZE_CLASSES[size]}`}
      style={style}
    >
      {icon && <Icon name={icon} size={13} />}
      {children}
    </button>
  );
}

interface CollapsibleProps {
  /// 标题行内容（短文案，居左）。
  title: ReactNode;
  /// 可选的副标题 / 描述（小字，居标题下方）。
  desc?: ReactNode;
  /// 默认是否展开。默认 false（折叠，符合"默认只显示标题 + 右箭头"语义）。
  defaultOpen?: boolean;
  /// 嵌在 Card padding=0 容器里时设为 true：移除上下 margin，仅靠 Card 的 borderBottom 分割。
  embedded?: boolean;
  children: ReactNode;
}

/// 折叠栏：默认收起，标题行右侧显示一个 `›` 箭头，点击切换展开/收起。展开时箭头
/// 旋转 90°。内容区域用 `grid-template-rows: 0fr ↔ 1fr` 过渡——浏览器把 `1fr`
/// 解析为内容实际高度，过渡到真实高度，避免 max-height 固定大值时短内容也走完
/// 整段动画 / 短内容关闭时延迟生效的"卡卡"感。要求 Chromium 117+（Tauri 自带），
/// 现代版本完全支持。
///
/// `embedded=true`：嵌在 `<Card padding={0}>` 里、与其他 Collapsible 共享一张 Card 时使用，
/// 底部加一道 0.5px 分隔。
/// `embedded=false`：独立 block，自带 Card 同款外观（border / radius / shadow）。
export function Collapsible({ title, desc, defaultOpen = false, embedded = false, children }: CollapsibleProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div
      className={`overflow-hidden shrink-0 ${
        embedded ? "border-b border-border" : "border border-border rounded-lg bg-surface"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full px-[18px] py-3.5 bg-transparent border-0 text-left font-inherit text-inherit flex items-center justify-between gap-3 cursor-pointer"
      >
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">{title}</div>
          {desc && <div className="text-[11.5px] text-foreground-variant mt-[3px] leading-relaxed">{desc}</div>}
        </div>
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center w-[18px] h-[18px] text-foreground-variant transition-transform duration-200 ${
            open ? "rotate-90" : "rotate-0"
          }`}
        >
          <Icon name="chevRight" size={14} />
        </span>
      </button>
      <div
        className="grid transition-[grid-template-rows] duration-200"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        {...(!open ? { inert: true } : {})}
        aria-hidden={!open}
      >
        <div className="overflow-hidden min-h-0">
          <div className="px-[18px] pb-[18px]">{children}</div>
        </div>
      </div>
    </div>
  );
}
