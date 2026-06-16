import React, { useState } from "react";
import { Icon } from "../../../Icon";

/**
 * Collapsible component for settings modal
 *
 * Uses Tailwind CSS classes, visual style consistent with STYLES.panel.
 * Implements expand/collapse transition using grid-template-rows animation.
 */
export interface SettingsCollapsibleProps {
  title: string;
  desc?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export const SettingsCollapsible: React.FC<SettingsCollapsibleProps> = ({
  title,
  desc,
  defaultOpen = false,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="rounded-lg bg-surface overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 p-4 text-left cursor-pointer"
      >
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          {desc && <p className="mt-1 text-xs text-foreground-variant">{desc}</p>}
        </div>
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center w-[18px] h-[18px] text-foreground-variant transition-transform duration-200 ${
            open ? "rotate-90" : ""
          }`}
        >
          <Icon name="chevRight" size={14} />
        </span>
      </button>
      <div
        className="grid transition-[grid-template-rows] duration-200"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden min-h-0">
          <div className="px-4 pb-4 grid grid-cols-1 gap-4" {...(!open ? { inert: true } : {})} aria-hidden={!open}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsCollapsible;
