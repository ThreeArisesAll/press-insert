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
        <span>
          {isClipboardHistory ? t("libraryManagementBar.clipboardName") : smartTruncate(name, { maxLength: 32 })}
        </span>
        <span className="text-xs">({contentCount})</span>
      </div>
    </div>
  );
};
