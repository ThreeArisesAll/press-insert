import React from "react";
import { createPortal } from "react-dom";
import { MoreContentIndicator, TopContentIndicator } from "../ScrollEdgeIndicators";
import type { AiMenuOption, MenuLayout } from "./types";

export interface AiActionMenuProps {
  menuRef: (node: HTMLDivElement | null) => void;
  menuContainerClassName: string;
  menuContainerStyle: React.CSSProperties;
  scrollContainerRef: (node: HTMLDivElement | null) => void;
  activeMenuScrollContainer: HTMLDivElement | null;
  menuLayout: MenuLayout;
  menuOptions: AiMenuOption[];
  activeMenuOptionId: string | null;
  onSelectOption: (option: AiMenuOption) => void;
}

const menuButtonClasses = {
  active:
    "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 bg-secondary font-bold text-foreground",
  inactive:
    "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 text-foreground/70 hover:bg-primary",
};

export function AiActionMenu({
  menuRef,
  menuContainerClassName,
  menuContainerStyle,
  scrollContainerRef,
  activeMenuScrollContainer,
  menuLayout,
  menuOptions,
  activeMenuOptionId,
  onSelectOption,
}: AiActionMenuProps) {
  return createPortal(
    <div
      ref={menuRef}
      data-testid="content-item-ai-menu"
      className={menuContainerClassName}
      style={menuContainerStyle}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div
        ref={scrollContainerRef}
        data-testid="content-item-ai-menu-scroll"
        className="overflow-y-auto scrollbar-hide"
        style={{ maxHeight: `${menuLayout.maxHeight}px` }}
      >
        {menuOptions.map((option) => {
          const isActive = activeMenuOptionId === option.id;
          const baseClass = isActive ? menuButtonClasses.active : menuButtonClasses.inactive;
          return (
            <button
              key={option.id}
              type="button"
              className={baseClass}
              onClick={(event) => {
                event.stopPropagation();
                onSelectOption(option);
              }}
            >
              <span data-testid={option.iconTestId} className="shrink-0">
                <option.icon className="h-4 w-4 shrink-0" />
              </span>
              <span className="truncate">{option.label}</span>
            </button>
          );
        })}
      </div>
      <TopContentIndicator
        scrollContainer={activeMenuScrollContainer}
        isEmpty={menuOptions.length === 0}
        backgroundColor="hsl(var(--surface-variant))"
      />
      <MoreContentIndicator
        scrollContainer={activeMenuScrollContainer}
        isEmpty={menuOptions.length === 0}
        backgroundColor="hsl(var(--surface-variant))"
      />
    </div>,
    document.body,
  );
}

AiActionMenu.displayName = "AiActionMenu";
