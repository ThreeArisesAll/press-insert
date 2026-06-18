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
        {kicker && <div className="text-xs uppercase text-foreground-variant mb-2">{kicker}</div>}
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="m-0 text-sm font-semibold text-foreground">{title}</h1>
          {titleRight}
        </div>
        {desc && <p className="mt-2 mb-0 text-sm text-foreground-variant max-w-[640px]">{desc}</p>}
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
  const glassyClasses = glassy ? " backdrop-blur-xl saturate-150 bg-background/40" : "";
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
  default: "bg-foreground/10 text-foreground border-transparent",
  blue: "bg-primary/15 text-primary border-transparent",
  ok: "bg-green-500/15 text-green-600 dark:text-green-400 border-transparent",
  outline: "bg-transparent text-foreground-variant border-border",
  dark: "bg-foreground text-background border-transparent",
};

const PILL_SIZE_CLASSES: Record<PillSize, string> = { sm: "px-2 py-[2px] text-xs", md: "px-2.5 py-1 text-sm" };

export function Pill({ children, tone = "default", size = "md", style }: PillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border whitespace-nowrap shrink-0 ${PILL_TONE_CLASSES[tone]} ${PILL_SIZE_CLASSES[size]}`}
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
  primary: "bg-foreground text-background border-transparent",
  blue: "bg-primary text-primary-foreground border-transparent",
  ghost: "bg-transparent text-foreground border-border",
  soft: "bg-foreground/[0.04] text-foreground border-transparent",
};

const BTN_SIZE_CLASSES: Record<BtnSize, string> = { sm: "px-2.5 py-[5px] text-xs", md: "px-3.5 py-[7px] text-sm" };

export function Btn({ children, variant = "ghost", size = "md", icon, style, onClick, disabled = false }: BtnProps) {
  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1 rounded-lg border font-inherit transition-colors duration-200 ${
        disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"
      } ${BTN_VARIANT_CLASSES[variant]} ${BTN_SIZE_CLASSES[size]}`}
      style={style}
    >
      {icon && <Icon name={icon} size={13} />}
      {children}
    </button>
  );
}
