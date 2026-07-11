import { type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../../../components/Icon";
import { STYLES } from "../constants";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`${STYLES.sectionTitle} mb-1 ${className}`}>{children}</div>;
}

interface SettingRowProps {
  label: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  description?: ReactNode;
}

export function SettingRow({ label, children, className = "", contentClassName = "", description }: SettingRowProps) {
  return (
    <div
      className={`grid gap-2 items-center ${className}`}
      style={{ gridTemplateColumns: "minmax(0, 240px) minmax(0, 1fr)" }}
    >
      <div className="min-w-0 self-center">
        <div className={STYLES.labelPrimary}>{label}</div>
        {description && <div className="mt-1 text-xs text-foreground-variant">{description}</div>}
      </div>
      <div className={`flex items-center min-w-0 ${contentClassName}`}>{children}</div>
    </div>
  );
}

interface CardProps {
  children: ReactNode;
  style?: CSSProperties;
  padding?: number;
  className?: string;
}

export function Card({ children, style, padding, className }: CardProps) {
  const baseClasses = "rounded-xl border border-border/20 bg-surface p-4";
  const combinedClasses = `${baseClasses}${className ? ` ${className}` : ""}`.trim();

  return (
    <div className={combinedClasses} style={{ ...(padding !== undefined ? { padding } : {}), ...style }}>
      {children}
    </div>
  );
}

export type PillTone = "default" | "main" | "ok" | "outline";
export type PillSize = "sm" | "md";

interface PillProps {
  children: ReactNode;
  tone?: PillTone;
  size?: PillSize;
  style?: CSSProperties;
}

const PILL_TONE_CLASSES: Record<PillTone, string> = {
  default: "bg-foreground text-background border-0",
  main: "bg-secondary text-foreground border-0",
  ok: "bg-green-600/10 text-green-600 border-0",
  outline: "bg-transparent text-foreground border border-border/20",
};

const PILL_SIZE_CLASSES: Record<PillSize, string> = { sm: "px-2 py-1 text-xs", md: "px-3 py-2 text-sm" };

export function Pill({ children, tone = "default", size = "md", style }: PillProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-border/20 whitespace-nowrap shrink-0 ${PILL_TONE_CLASSES[tone]} ${PILL_SIZE_CLASSES[size]}`}
      style={style}
    >
      {children}
    </span>
  );
}

export type BtnVariant = "primary" | "main" | "ghost" | "soft";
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
  primary: "bg-foreground hover:bg-primary text-background border-0",
  main: "bg-secondary hover:bg-primary text-foreground border-0",
  ghost: "bg-transparent hover:bg-primary text-foreground border border-border/20",
  soft: "bg-foreground-variant text-background border-0",
};

const BTN_SIZE_CLASSES: Record<BtnSize, string> = { sm: "px-2 py-1 text-xs", md: "px-3 py-2 text-xs" };

export function Btn({ children, variant = "ghost", size = "md", icon, style, onClick, disabled = false }: BtnProps) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex shrink-0 grow-0 items-center gap-1 rounded-sm uppercase transition-colors duration-200 ${
        disabled ? "cursor-not-allowed opacity-40" : ""
      } ${BTN_VARIANT_CLASSES[variant]} ${BTN_SIZE_CLASSES[size]}`}
      style={style}
    >
      {icon && <Icon name={icon} size={12} />}
      {children}
    </button>
  );
}

interface PrefsLoadingCardProps {
  error: string | null;
  loading: boolean;
  onRetry: () => void;
  t: (key: string) => string;
}

export function PrefsLoadingCard({ error, loading, onRetry, t }: PrefsLoadingCardProps) {
  const loadingClasses = "cursor-not-allowed opacity-40";
  const secondaryButtonBase = "uppercase rounded-sm bg-secondary hover:bg-primary px-3 py-2 text-foreground";
  return (
    <Card>
      {error ?
        <div role="alert" className="flex flex-col gap-2">
          <div className="text-sm text-destructive">
            {t("common.settingsLoadFailed")}：{error}
          </div>
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            className={`self-start ${secondaryButtonBase} text-sm ${loading ? loadingClasses : ""}`}
          >
            {loading ? t("common.loading") : t("common.retry")}
          </button>
        </div>
      : <div className="text-sm text-foreground">{t("common.loading")}</div>}
    </Card>
  );
}
