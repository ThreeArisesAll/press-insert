import React from "react";
import { useI18n } from "../i18n";
import { smartTruncate } from "../utils/textTruncation";
import { Clipboard } from "./Icon";

export interface LibraryItemProps {
  id: string;
  name: string;
  contentCount: number;
  isSelected: boolean;
  isClipboardHistory?: boolean;
  disableHoverStyle?: boolean;
  isDisabled?: boolean;
  isDropTarget?: boolean;
  variant?: "horizontal" | "sidebar";
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDragOver?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragLeave?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLDivElement>) => void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * LibraryItem - Pure presentational component for library tab button
 * Supports both horizontal strip tabs (`SingleColumn`) and vertical sidebar rows (`TwoPaneSplit`).
 */
export const LibraryItem: React.FC<LibraryItemProps> = ({
  id,
  name,
  contentCount,
  isSelected,
  isClipboardHistory = false,
  disableHoverStyle = false,
  isDisabled = false,
  isDropTarget = false,
  variant = "horizontal",
  onSelect,
  onContextMenu,
  onDragOver,
  onDragLeave,
  onDrop,
  className = "",
  style = {},
}) => {
  const { t } = useI18n();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      onSelect();
    }
  };

  const handleClick = () => {
    onSelect();
  };

  const displayName =
    isClipboardHistory ? t("libraryManagementBar.clipboardName") : smartTruncate(name, { maxLength: 32 });

  if (variant === "sidebar") {
    const sidebarClasses = [
      "relative",
      "w-full",
      "rounded-[7px]",
      "pl-3",
      "pr-2.5",
      "py-2",
      "perfect-flat",
      "select-none",
      "text-xs",
      "font-semibold",
      "transition-colors",
      "duration-150",
      "border",
    ];

    if (isDisabled) {
      sidebarClasses.push(
        "cursor-not-allowed",
        "opacity-40",
        "bg-transparent",
        "border-transparent",
        "text-foreground-variant",
      );
    } else if (isSelected) {
      sidebarClasses.push("cursor-pointer", "bg-background", "border-border/35", "text-foreground", "shadow-sm");
    } else {
      sidebarClasses.push(
        "cursor-pointer",
        "bg-transparent",
        "border-transparent",
        "text-foreground/85",
        !disableHoverStyle ? "hover:bg-surface-variant/65 hover:text-foreground" : "",
      );
    }

    if (isDropTarget) {
      sidebarClasses.push(
        "ring-2",
        "ring-primary",
        "ring-inset",
        "!bg-primary/15",
        "!border-primary",
        "!text-foreground",
      );
    }

    if (className) {
      sidebarClasses.push(className);
    }

    return (
      <div
        id={`desktop-e2e-library-${id}`}
        data-library-item={id}
        data-drop-target={isDropTarget || undefined}
        data-sidebar-item="true"
        className={sidebarClasses.filter(Boolean).join(" ")}
        style={style}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        tabIndex={isSelected ? 0 : -1}
        aria-selected={isSelected}
        aria-disabled={isDisabled || undefined}
        role="tab"
        aria-label={t("libraryManagementBar.itemsCount", { name, count: contentCount })}
      >
        {isSelected && (
          <span
            data-testid="sidebar-active-rail"
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-[2px] bg-primary"
          />
        )}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isClipboardHistory && <Clipboard className="h-3.5 w-3.5 flex-shrink-0 text-primary" />}
            <span className="truncate">{displayName}</span>
          </div>
          <span
            data-testid={`sidebar-library-count-${id}`}
            className={`font-mono text-[11px] tabular-nums font-bold rounded px-1.5 py-0.5 leading-none flex-shrink-0 ${
              isDropTarget ? "bg-primary text-primary-foreground"
              : isSelected ? "bg-primary/15 text-primary"
              : "bg-surface-variant/75 text-foreground-variant"
            }`}
          >
            {contentCount}
          </span>
        </div>
      </div>
    );
  }

  const baseClasses = ["flex-shrink-0", "p-2", "perfect-flat", "select-none"];

  if (isDisabled) {
    baseClasses.push(
      "cursor-not-allowed",
      "opacity-40",
      "bg-surface",
      "font-semibold",
      "text-xs",
      "text-foreground-variant",
    );
  } else if (isSelected) {
    baseClasses.push("cursor-pointer", "bg-secondary", "text-background", "font-semibold", "text-xs");
  } else {
    baseClasses.push(
      "cursor-pointer",
      "bg-surface",
      "font-semibold",
      "text-xs",
      "text-foreground",
      "bg-surface-variant",
    );
  }

  if (isDropTarget) {
    baseClasses.push("ring-2", "ring-primary", "ring-inset", "!bg-primary/20", "!text-foreground");
  }

  if (className) {
    baseClasses.push(className);
  }

  return (
    <div
      id={`desktop-e2e-library-${id}`}
      data-library-item={id}
      data-drop-target={isDropTarget || undefined}
      className={baseClasses.join(" ")}
      style={style}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onContextMenu={onContextMenu}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      tabIndex={isSelected ? 0 : -1}
      aria-selected={isSelected}
      aria-disabled={isDisabled || undefined}
      role="tab"
      aria-label={t("libraryManagementBar.itemsCount", { name, count: contentCount })}
    >
      <div
        className={`flex items-center gap-1.5 ${!isSelected && !disableHoverStyle && !isDisabled ? " transition-colors duration-200 hover:text-primary" : ""}`}
      >
        {isClipboardHistory && <Clipboard className="h-4 w-4" />}
        <span>{displayName}</span>
        <span className="text-xs">({contentCount})</span>
      </div>
    </div>
  );
};
