import type { ReactNode } from "react";
import { STYLES } from "../constants";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`${STYLES.sectionTitle} mb-2 ${className}`}>{children}</div>;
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
      style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
    >
      <div className="min-w-0 self-center">
        <div className={STYLES.labelPrimary}>{label}</div>
        {description && <div className="mt-1 text-xs text-foreground-variant">{description}</div>}
      </div>
      <div className={`flex items-center min-w-0 ${contentClassName}`}>{children}</div>
    </div>
  );
}
