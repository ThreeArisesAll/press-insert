// Shared atoms (SectionTitle / SettingRow) across settings sections.

import type { ReactNode } from "react";
import { STYLES } from "../constants";

export function SectionTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`${STYLES.sectionTitle} mb-1.5 ${className}`}>{children}</div>;
}

interface SettingRowProps {
  label: string;
  children: ReactNode;
  className?: string;
}

export function SettingRow({ label, children, className = "" }: SettingRowProps) {
  return (
    <div
      className={`grid gap-2 py-2 items-center ${className}`}
      style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
    >
      <div className="min-w-0 self-center">
        <div className={STYLES.labelPrimary}>{label}</div>
      </div>
      <div className="flex items-center min-w-0">{children}</div>
    </div>
  );
}
